import { test, expect } from '@playwright/test';

const problems = [];
test.beforeEach(async ({ page }) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
});
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));

test.describe('with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('first visit plays the sequence, then hands over to the page by itself', async ({ page }) => {
    await page.goto('/');
    const intro = page.locator('#intro');
    await expect(intro).toBeVisible();
    await expect(page.locator('#intro .lockup')).toHaveAttribute('aria-label', 'HAMXELL');
    await expect(page.locator('main')).toHaveJSProperty('inert', true);
    await expect(intro).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator('main')).toHaveJSProperty('inert', false);
  });

  test('Escape skips it immediately', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#intro')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 });
    await expect(page.getByRole('heading', { name: 'Not just a portfolio.' })).toBeVisible();
  });

  test('a click skips it', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#intro')).toBeVisible();
    await page.mouse.click(20, 20);
    await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 });
  });

  test('plays again after refresh and when returning home', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Escape');
    await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 });
    await page.reload();
    await expect(page.locator('#intro')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 });
    await page.goto('/projects');
    await page.goto('/');
    await expect(page.locator('#intro')).toBeVisible();
  });

  test('inner pages never show it', async ({ page }) => {
    await page.goto('/projects');
    await expect(page.locator('#intro')).toHaveCount(0);
  });
});

test('reduced motion never plays it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#intro')).toHaveCount(0);
  await expect(page.locator('main')).toHaveJSProperty('inert', false);
});

test('footer carries the HAMXELL lockup and tagline', async ({ page }) => {
  await page.goto('/');
  const footer = page.locator('footer');
  await expect(footer.getByRole('img', { name: 'HAMXELL' })).toBeVisible();
  await expect(footer).toContainText('One ecosystem. Multiple products. One identity.');
  await expect(footer.locator('.lockup .logo-h')).toHaveCount(4);
});

test('the intro page keeps the page without horizontal overflow @mobile', async ({ page }) => {
  await page.goto('/');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
