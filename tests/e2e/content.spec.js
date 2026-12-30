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

test('releases and sections added in the CMS appear on the project page and public changelog', async ({ page, baseURL }) => {
  watch(page);
  const api = await adminApi(baseURL);
  let p = await api.call('POST', '/api/admin/projects', { name: 'Signal Board', slug: 'signal-board', summary: 'A dashboard prototype for content checks.', lifecycleStatus: 'PROTOTYPE' });
  p = await api.call('PATCH', `/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
  const s1 = await api.call('POST', `/api/admin/projects/${p.id}/sections`, { heading: 'The problem', body: 'Status pages hide the real state.\n\nSecond paragraph.' });
  await api.call('POST', `/api/admin/projects/${p.id}/sections`, { heading: 'The approach', body: 'Small, honest indicators.' });
  const s3 = await api.call('POST', `/api/admin/projects/${p.id}/sections`, { heading: 'What we learned', body: 'Less is clearer.' });
  await api.call('PUT', `/api/admin/projects/${p.id}/sections/order`, { orderedIds: [s3.id, s1.id, (await api.call('GET', `/api/admin/projects/${p.id}/sections`)).find((s) => s.heading === 'The approach').id] });
  await api.call('POST', `/api/admin/projects/${p.id}/releases`, { version: '0.2.0', releasedAt: '2026-12-01T09:00:00Z', title: 'Honest status badges', featuresAdded: ['Lifecycle badge on every card'], bugFixes: ['Fixed stale cache after publishing'], reason: 'Visitors confused prototypes with products.', visibility: 'PUBLIC_CHANGELOG' });
  await api.call('POST', `/api/admin/projects/${p.id}/releases`, { version: '0.1.0', releasedAt: '2026-11-01T09:00:00Z', title: 'Internal spike', visibility: 'PRIVATE' });

  await page.goto('/projects/signal-board');
  const headings = await page.locator('.case-section > h2').allTextContents();
  expect(headings).toEqual(['What we learned', 'The problem', 'The approach', 'Version history']);
  await expect(page.getByRole('navigation', { name: 'On this page' })).toBeVisible();
  await expect(page.getByText('Second paragraph.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Honest status badges' })).toBeVisible();
  await expect(page.getByText('Internal spike')).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Changelog' }).click();
  await expect(page).toHaveURL(/\/changelog$/);
  await expect(page.getByRole('heading', { name: 'Honest status badges' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Signal Board' })).toBeVisible();
  await expect(page.getByText('Lifecycle badge on every card')).toBeVisible();
  await expect(page.getByText('Internal spike')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(await (await page.request.get('/sitemap.xml')).text()).toContain('/changelog');
  await api.dispose();
});

test('a forged changelog cursor gets a 404 page, not a server error @mobile', async ({ page }) => {
  watch(page);
  const res = await page.goto('/changelog?cursor=!!!');
  expect(res.status()).toBe(404);
});
