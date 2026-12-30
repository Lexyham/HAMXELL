import { test, expect } from '@playwright/test';
for (const [w, h] of [[1440, 900], [820, 1180], [390, 844], [320, 640]]) for (const scheme of ['dark', 'light']) {
  test(`shell ${w} ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/about');
    const toggle = page.locator('#mode-toggle');
    if (await toggle.isVisible()) {
      const before = await page.locator('html').evaluate((e) => getComputedStyle(e).backgroundColor);
      const lum = (c) => c.match(/\d+/g).slice(0, 3).reduce((n, v) => n + +v, 0);
      const name = async () => (lum(await page.locator('html').evaluate((e) => getComputedStyle(e).backgroundColor)) < 200 ? 'dark' : 'light');
      await page.screenshot({ path: `test-results/shots/${w}-${await name()}.png`, fullPage: true });
      await toggle.click();
      const after = await page.locator('html').evaluate((e) => getComputedStyle(e).backgroundColor);
      expect(after).not.toBe(before);
      await page.reload();
      expect(await page.locator('html').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(after);
      await page.screenshot({ path: `test-results/shots/${w}-${await name()}.png`, fullPage: true });
    }
    await page.locator('#open-palette').click();
    await expect(page.locator('#palette')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('#open-notices').click();
    await expect(page.locator('#notices-drawer')).toBeVisible();
    await page.keyboard.press('Escape');
    for (const href of await page.locator('.footer-nav a').evaluateAll((l) => l.map((a) => a.getAttribute('href')))) expect((await page.request.get(href)).status(), href).toBeLessThan(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
test('blinds show the page name, and not with reduced motion', async ({ page }) => {
  for (const [motion, count] of [['no-preference', 1], ['reduce', 0]]) {
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('/');
    await page.locator('.footer-nav a[href="/about"]').click();
    await page.waitForURL('**/about');
    await expect(page.locator('.blinds')).toHaveCount(count);
  }
});

test('the open mobile menu can be closed by its button and keeps the page behind it inert', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/privacy');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.evaluate(() => scrollTo(0, 0));
  const toggle = page.locator('#nav-toggle');
  await toggle.click();
  await expect(page.locator('#main')).toHaveJSProperty('inert', true);
  await toggle.click(); // fails if the menu covers the button
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main')).toHaveJSProperty('inert', false);
  await toggle.click();
  await page.setViewportSize({ width: 1200, height: 780 });
  await expect(page.locator('#main')).toHaveJSProperty('inert', false);
});
