// Runs after restricted.spec.js, which counts every gate grant.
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

for (const javaScriptEnabled of [true, false]) {
  test(`restricted changelog entries are redacted stubs that lead through the gate (JavaScript ${javaScriptEnabled ? 'on' : 'off'}) @mobile`, async ({ browser, baseURL }, info) => {
    const api = await adminApi(baseURL);
    const tag = `${info.project.name}-${javaScriptEnabled ? 'js' : 'nojs'}`;
    let p = await api.call('POST', '/api/admin/projects', { name: `Cipher ${tag}`, slug: `cipher-${tag}`, summary: 'A restricted project for stub checks.', lifecycleStatus: 'PROTOTYPE' });
    p = await api.call('PATCH', `/api/admin/projects/${p.id}`, { publicationStatus: 'RESTRICTED', expectedVersion: p.version });
    await api.call('POST', `/api/admin/projects/${p.id}/releases`, { version: '9.9.9', releasedAt: new Date().toISOString(), title: 'Hidden title', visibility: 'PUBLIC_CHANGELOG' });

    const ctx = await browser.newContext({ baseURL, javaScriptEnabled });
    const page = await ctx.newPage(); watch(page);
    // Changelog page, home page and two pages that carry the context strip.
    for (const url of ['/changelog', '/', '/lab', '/capabilities']) {
      const res = await page.goto(url);
      expect(res.status(), url).toBe(200);
      const html = await page.content();
      for (const secret of ['Cipher', 'cipher-', 'Hidden title', '9.9.9']) expect(html, url).not.toContain(secret);
      await expect(page.locator('main').getByText('Restricted', { exact: true }).first(), url).toBeAttached();
      await expect(page.locator('main a[href="/restricted"]').first(), url).toBeAttached();
    }
    await page.goto('/changelog');
    await page.locator('.release-restricted a').first().click();
    await expect(page).toHaveURL(/\/restricted$/);
    for (const box of ['responsibility', 'risksRead', 'ageDeclaration']) await page.locator(`input[name="${box}"]`).check();
    await page.locator('[data-gate-submit]').click();
    await expect(page).toHaveURL(/\/restricted\/projects/);
    await expect(page.getByText(`Cipher ${tag}`).first()).toBeVisible();
    await ctx.close(); await api.dispose();
  });
}
