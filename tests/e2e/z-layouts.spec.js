import { test, expect, request as pwRequest } from '@playwright/test';

const problems = [];
const watch = (page) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
};
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));

async function adminApi(baseURL) {
  const ctx = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const res = await ctx.post('/api/admin/auth/login', { data: { email: 'owner@hamxell.test', password: 'correct horse battery staple' } });
  expect(res.ok()).toBeTruthy();
  const csrf = (await res.json()).data.csrfToken;
  const call = async (method, url, data) => {
    const r = await ctx.fetch(url, { method, data, headers: { 'x-csrf-token': csrf } });
    expect(r.status(), `${method} ${url}`).toBeLessThan(300);
    return r.status() === 204 ? null : (await r.json()).data;
  };
  return { call, dispose: () => ctx.dispose() };
}

const publish = async (api, body) => {
  const p = await api.call('POST', '/api/admin/projects', body);
  return api.call('PATCH', `/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
};

test('quick demo shows the stage first and keeps the long write-up collapsed; lab is edge to edge and labelled', async ({ page, baseURL }) => {
  watch(page);
  const api = await adminApi(baseURL);
  const demo = await publish(api, { name: 'Pocket Tool', slug: 'pocket-tool', summary: 'A tiny utility.', description: 'Long narrative paragraph.', lifecycleStatus: 'LIVE', layout: 'QUICK_DEMO', externalUrl: 'https://example.com/tool', technologies: ['Hono'] });
  await api.call('POST', `/api/admin/projects/${demo.id}/sections`, { heading: 'Demo clip', blockType: 'video', data: { url: 'https://example.com/clip', caption: 'Clip' } });
  await api.call('POST', `/api/admin/projects/${demo.id}/sections`, { heading: 'How it was built', body: 'Hidden until expanded.' });
  const lab = await publish(api, { name: 'Noise Field', slug: 'noise-field', summary: 'A visual test.', lifecycleStatus: 'PROTOTYPE', layout: 'LAB_EXPERIMENT', isExperimental: true });
  await api.call('POST', `/api/admin/projects/${lab.id}/sections`, { heading: 'Notes', body: 'Lab notes body.' });

  await page.goto('/projects/pocket-tool');
  const order = await page.evaluate(() => [...document.querySelector('article.project').children].map((n) => n.className || n.tagName.toLowerCase()));
  expect(order[0]).toMatch(/demo-stage/);
  await expect(page.locator('.demo-stage').getByRole('link', { name: 'Watch video' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Launch' })).toHaveAttribute('href', 'https://example.com/tool');
  await expect(page.getByText('Hidden until expanded.')).toBeHidden();
  await page.getByText('Read the full write-up').click();
  await expect(page.getByText('Hidden until expanded.')).toBeVisible();
  await expect(page.getByText('Long narrative paragraph.')).toBeVisible();
  await expect(page.locator('.demo-stage').getByRole('heading', { name: 'Demo clip' })).toHaveCount(0);

  await page.goto('/projects/noise-field');
  await expect(page.locator('.lab-stage')).toBeVisible();
  await expect(page.locator('.lab-flag')).toContainText('not a finished product');
  const box = await page.locator('.lab-stage').boundingBox();
  const vw = page.viewportSize().width;
  expect(box.x).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThanOrEqual(vw - 20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await expect(page.getByText('Lab notes body.')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Connected context' })).toBeVisible();
  await api.dispose();
});

test('connected context strip: journal article shows its related projects, recent updates, and opens the inquiry drawer', async ({ page, baseURL }) => {
  watch(page);
  const api = await adminApi(baseURL);
  const proj = await publish(api, { name: 'Linked Build', slug: 'linked-build', summary: 'Linked from a post.', lifecycleStatus: 'LIVE' });
  await api.call('POST', `/api/admin/projects/${proj.id}/releases`, { version: '1.0.0', releasedAt: '2026-12-02T09:00:00Z', title: 'First public cut', visibility: 'PUBLIC_CHANGELOG' });
  await api.call('POST', '/api/admin/journal', { slug: 'strip-post', title: 'Strip post', excerpt: 'E', body: 'Body for the strip post.', relatedProjectIds: [proj.id], isPublished: true });
  await api.call('POST', '/api/admin/journal', { slug: 'plain-post', title: 'Plain post', excerpt: 'E', body: 'No links here.', isPublished: true });

  await page.goto('/journal/strip-post');
  const strip = page.getByRole('complementary', { name: 'Connected context' });
  await expect(strip.getByRole('region', { name: 'Related projects' }).getByRole('link', { name: /Linked Build/ })).toHaveAttribute('href', '/projects/linked-build');
  await expect(strip.getByText(/First public cut/)).toBeVisible();
  await strip.getByRole('button', { name: 'Request a similar build' }).click();
  await expect(page.locator('#inquiry-drawer')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/journal/plain-post');
  const plain = page.getByRole('complementary', { name: 'Connected context' });
  await expect(plain.getByRole('region', { name: 'Related projects' })).toHaveCount(0);
  await expect(plain.getByRole('button', { name: 'Request a similar build' })).toBeVisible();

  await page.goto('/capabilities');
  await expect(page.getByRole('complementary', { name: 'Connected context' })).toBeVisible();
  await page.goto('/lab');
  await expect(page.getByRole('complementary', { name: 'Connected context' })).toBeVisible();
  await api.dispose();
});
