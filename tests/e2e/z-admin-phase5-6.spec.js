import { test, expect } from '@playwright/test';

async function login(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('admin control centre exposes all principal areas with clear active navigation', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeAttached();
  const expected = ['Dashboard', 'Projects', 'Experiments', 'Import', 'Content', 'Announcements', 'Inquiries', 'Reports', 'Vault', 'Settings', 'Operations', 'Security'];
  for (const label of expected) await expect(page.locator('.rail nav').getByRole('button', { name: label, exact: true })).toBeVisible();
  await page.locator('.rail nav').getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  await expect(page.locator('.rail nav').getByRole('button', { name: 'Reports', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.view-heading')).toContainText('CONTROL CENTRE');
});

test('admin navigation remains usable on mobile and exposes secondary views through More @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await login(page);
  await expect(page.locator('.rail')).toBeVisible();
  await page.locator('.rail nav').getByRole('button', { name: 'More', exact: true }).click();
  const more = page.getByRole('dialog', { name: 'More workspace sections' });
  await expect(more.getByRole('button', { name: 'Security', exact: true })).toBeVisible();
  await more.getByRole('button', { name: 'Security', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('browser Back and Forward restore the previous admin section', async ({ page }) => {
  await login(page);
  await page.locator('.rail nav').getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await page.goBack(); await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goForward(); await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
});

test('admin motion is fully suppressed for reduced-motion users', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page);
  const item = page.locator('.admin-motion-item').first();
  await expect(item).toBeVisible();
  const motion = await item.evaluate((el) => ({ opacity: getComputedStyle(el).opacity, transform: getComputedStyle(el).transform, animation: getComputedStyle(el).animationDuration, transition: getComputedStyle(el).transitionDuration }));
  expect(motion.opacity).toBe('1');
  expect(motion.transform).toBe('none');
  expect(parseFloat(motion.animation)).toBeLessThanOrEqual(0.001);
  expect(parseFloat(motion.transition)).toBeLessThanOrEqual(0.001);
});
