import { test, expect } from '@playwright/test';

async function login(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('widget order persists, preview resizes, slide and button both confirm', async ({ page }) => {
  await login(page);
  await page.locator('.card[data-id="drafts"]').getByRole('button', { name: 'Move earlier' }).click();
  await expect(page.getByText('Layout saved.')).toBeVisible();
  await page.reload();
  await expect(page.locator('.card').first()).toContainText('Drafts');

  await page.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Layout Probe'); await page.getByLabel('Slug').fill('layout-probe');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await page.getByRole('button', { name: 'Open draft preview' }).click();
  await page.getByRole('button', { name: 'Mobile' }).click();
  await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Layout Probe' })).toBeVisible();
  expect((await page.locator('iframe').boundingBox()).width).toBeLessThanOrEqual(392);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const slider = page.getByRole('slider'); const box = await slider.boundingBox(); const y = box.y + box.height / 2;
  await page.mouse.click(box.x + box.width - 4, y);
  await expect(slider).toBeVisible();
  await page.mouse.move(box.x + 20, y); await page.mouse.down(); await page.mouse.move(box.x + box.width, y, { steps: 10 }); await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await expect(page.getByText('Layout Probe')).toHaveCount(0);
});

test('narrow screens get a bottom bar and card rows @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await login(page);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('option', { name: 'Go to Reports' }).click();
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
