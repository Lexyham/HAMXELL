import { test, expect } from '@playwright/test';

const PUBLIC_ROUTES = [
  '/', '/about', '/capabilities', '/lab', '/projects', '/journal',
  '/changelog', '/contact', '/privacy', '/terms', '/404', '/restricted',
  '/restricted/projects',
];
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];

async function expectNoHorizontalOverflow(page, route, width) {
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body?.scrollWidth ?? 0,
  }));
  expect(metrics.document, `${route} at ${width}px has document overflow: ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.viewport + 1);
  expect(metrics.body, `${route} at ${width}px has body overflow: ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.viewport + 1);
}

for (const route of PUBLIC_ROUTES) {
  test(`responsive layout is verified in both themes: ${route}`, async ({ browser }) => {
    for (const mode of ['dark', 'light']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
      await context.addInitScript((value) => localStorage.setItem('hx-mode', value), mode);
      const page = await context.newPage();
      const response = await page.goto(route);
      const expectedStatus = route === '/404' ? 404 : 200;
      expect(response?.status(), `${route} should return ${expectedStatus} in ${mode} mode`).toBe(expectedStatus);
      await page.locator('#main').waitFor({ state: 'visible' });
      await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
      const expectedBackground = mode === 'dark' ? 'rgb(16, 21, 19)' : 'rgb(244, 241, 232)';
      await expect.poll(() => page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(expectedBackground);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: width < 500 ? 780 : 900 });
        await expectNoHorizontalOverflow(page, route, width);
      }
      await context.close();
    }
  });
}

test('public theme switching preserves page structure and does not overflow on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/');
  const toggle = page.locator('#mode-toggle');
  await expect(toggle).toBeVisible();
  const sectionIds = await page.locator('main section[id]').evaluateAll((els) => els.map((el) => el.id));
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', /dark|light/);
  expect(await page.locator('main section[id]').evaluateAll((els) => els.map((el) => el.id))).toEqual(sectionIds);
  await expectNoHorizontalOverflow(page, '/', 320);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mode', /dark|light/);
});

test('public keyboard focus remains visible and skip link reaches main content', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const skip = page.locator('.skip');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});

test('admin responsive shell and all principal views stay within viewport in both themes', async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('hx-admin-mode', 'light'); sessionStorage.setItem('seeded', '1'); } });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const views = ['Dashboard', 'Projects', 'Experiments', 'Import', 'Content', 'Announcements', 'Inquiries', 'Reports', 'Vault', 'Settings', 'Operations', 'Security'];
  for (const mode of ['dark', 'light']) {
    const desiredLabel = mode === 'dark' ? 'Switch to dark mode' : 'Switch to light mode';
    const currentMode = await page.locator('html').getAttribute('data-mode');
    if (currentMode !== mode) await page.getByRole('button', { name: desiredLabel }).click();
    await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
    for (const view of views) {
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.locator('.rail nav').getByRole('button', { name: view, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: { Content: 'Journal', Settings: 'Site settings', Vault: 'Developer Vault' }[view] ?? view })).toBeVisible();
      for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: width < 500 ? 780 : 900 });
        await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
        await expectNoHorizontalOverflow(page, `/backdoor#${view}`, width);
      }
    }
  }
});

test('baseline security headers and unauthenticated admin API denial are present', async ({ request }) => {
  const page = await request.get('/');
  expect(page.status()).toBeLessThan(500);
  const headers = page.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['content-security-policy']).toBeTruthy();
  const privateApi = await request.get('/api/admin/projects');
  expect([401, 403]).toContain(privateApi.status());
});
