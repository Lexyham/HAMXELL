import { test, expect } from '@playwright/test';

const DARK = 'rgb(16, 21, 19)';
const LIGHT = 'rgb(244, 241, 232)';
const bg = (page, selector) => page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);
const SECTIONS = ['.hero', '#flagship', '#capabilities', '#lab', '#contact'];

test('homepage sections alternate, and swap with the mode without reordering @mobile', async ({ page }) => {
  await page.goto('/');
  const order = await page.locator('main section.act').evaluateAll((els) => els.map((e) => e.id));
  for (const s of SECTIONS) await expect(page.locator(s)).toHaveAttribute('data-tone', /dark|light/);
  const before = [];
  for (const s of SECTIONS) before.push(await bg(page, s));
  expect(before).toEqual([DARK, LIGHT, DARK, LIGHT, DARK]);
  await page.locator('#mode-toggle').click();
  await expect.poll(() => bg(page, SECTIONS[0])).toBe(LIGHT);
  const after = [];
  for (const s of SECTIONS) after.push(await bg(page, s));
  expect(after).toEqual([LIGHT, DARK, LIGHT, DARK, LIGHT]);
  expect(await page.locator('main section.act').evaluateAll((els) => els.map((e) => e.id))).toEqual(order);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('the switch works by keyboard, is labelled, persists and applies before the body exists @mobile', async ({ page }) => {
  await page.addInitScript(() => new MutationObserver((_, o) => { if (document.body) { window.modeAtBody = document.documentElement.dataset.mode ?? 'default'; o.disconnect(); } }).observe(document, { childList: true, subtree: true }));
  await page.emulateMedia({ colorScheme: 'light' }); // the device setting is deliberately not an input
  await page.goto('/');
  expect(await bg(page, 'body')).toBe(DARK);
  const toggle = page.getByRole('button', { name: 'Switch to light mode' });
  await toggle.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible();
  await page.goto('/about');
  expect(await page.evaluate(() => window.modeAtBody)).toBe('light');
  expect(await bg(page, 'body')).toBe(LIGHT);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#F4F1E8');
});

test('the owner sets the default mode, a visitor choice wins, and a restore point brings it back', async ({ page, browser, baseURL }) => {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.toolbar').getByText('Theme', { exact: true }).click();
  await page.getByLabel('Default mode').selectOption('light');
  await page.getByRole('button', { name: 'Save default mode' }).click();
  await expect(page.getByText(/now see Light/)).toBeVisible();
  const visitor = await (await browser.newContext({ baseURL })).newPage();
  await visitor.goto('/');
  expect(await bg(visitor, 'body')).toBe(LIGHT);
  await visitor.locator('#mode-toggle').click();
  await visitor.reload();
  expect(await bg(visitor, 'body')).toBe(DARK);
  await page.getByRole('button', { name: /^Restore theme from/ }).first().click();
  await page.getByRole('button', { name: 'Restore without sliding' }).click();
  await expect(page.getByText('Restored: Dark is the default.')).toBeVisible();
  await visitor.context().close();
});

test('a large flagship cover never widens a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  // Build the card here so the check does not depend on which projects earlier tests created.
  await page.locator('#flagship').evaluate((section) => {
    section.insertAdjacentHTML('beforeend', '<ul class="track"><li><a class="flag-card" href="/projects"><span class="flag-media"><img alt="" width="640" height="360" src="/favicon.svg"></span><h3>Cover</h3></a></li></ul>');
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('admin theme preference is independent from the public-site preference', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('hx-mode', 'dark'); if (!sessionStorage.getItem('seeded')) { localStorage.removeItem('hx-admin-mode'); sessionStorage.setItem('seeded', '1'); } });
  await page.goto('/backdoor');
  const signInToggle = page.getByRole('button', { name: 'Switch to light mode' });
  await expect(signInToggle).toBeVisible();
  await signInToggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  expect(await page.evaluate(() => localStorage.getItem('hx-admin-mode'))).toBe('light');
  expect(await page.evaluate(() => localStorage.getItem('hx-mode'))).toBe('dark');

  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const workspaceToggle = page.getByRole('button', { name: 'Switch to dark mode' });
  await expect(workspaceToggle).toBeVisible();
  await workspaceToggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('hx-admin-mode'))).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('hx-mode'))).toBe('dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');

  await page.goto('/');
  await page.locator('#mode-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await page.goto('/backdoor');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
});
