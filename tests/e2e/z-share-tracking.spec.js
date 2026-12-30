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


test('share card meta, Share button, card-click tracking and web vitals beacons', async ({ page, baseURL, context }) => {
  watch(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const api = await adminApi(baseURL);
  let p = await api.call('POST', '/api/admin/projects', { name: 'Share Probe', slug: 'share-probe', summary: 'A project used to test sharing.', lifecycleStatus: 'PROTOTYPE' });
  p = await api.call('PATCH', `/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
  const events = [];
  await page.route('**/api/v1/events', async (route) => { try { events.push(JSON.parse(route.request().postData() ?? '{}')); } catch {} await route.fulfill({ status: 204 }); });

  await page.goto('/projects');
  await page.locator('.card[data-card-id] a[href="/projects/share-probe"]').first().click();
  await expect(page).toHaveURL(/\/projects\/share-probe$/);
  expect(events.some((e) => e.type === 'PROJECT_CLICK' && e.projectId === p.id)).toBe(true);

  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/api\/v1\/projects\/share-probe\/card\.png$/);
  const card = await page.request.get('/api/v1/projects/share-probe/card.png');
  expect(card.status()).toBe(200); expect(card.headers()['content-type']).toBe('image/png');

  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  const share = page.getByRole('button', { name: /^Share Share Probe/ });
  await share.click();
  await expect(share).toHaveText('Link copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/projects\/share-probe$/);

  await page.goto('/about');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => events.filter((e) => e.type === 'WEB_VITAL' && e.path === '/about').length).toBeGreaterThan(0);
  for (const e of events.filter((x) => x.type === 'WEB_VITAL')) expect(['LCP', 'CLS', 'INP', 'FCP', 'TTFB']).toContain(e.metric);
  await api.dispose();
});
