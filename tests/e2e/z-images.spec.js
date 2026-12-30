import { test, expect } from '@playwright/test';

test('the home and About images load', async ({ page }) => {
  for (const [path, count] of [['/', 1], ['/about', 3]]) {
    await page.goto(path);
    const images = page.locator('img[src^="/images/"]');
    await expect(images).toHaveCount(count);
    for (const img of await images.all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
    }
  }
});
