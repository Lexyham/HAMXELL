import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PIN = '482915';
const PAGES = ['/', '/projects', '/lab', '/journal', '/contact', '/about', '/capabilities', '/changelog', '/restricted', '/privacy', '/backdoor'];
const axe = async (page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
async function signIn(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Vault' })).toBeVisible();
}

for (const path of PAGES) {
  test(`axe: ${path} @mobile`, async ({ page }) => { await page.goto(path); await (path === '/backdoor' ? page.getByLabel('Email').waitFor() : page.waitForLoadState('networkidle')); expect.soft(await axe(page)).toEqual([]); });
}

test('keyboard: first Tab reaches the skip link', async ({ page }) => {
  await page.goto('/'); await page.keyboard.press('Tab');
  await expect(page.locator('.skip')).toBeFocused();
});

test('motion on: no CSP or script errors, curtain navigates', async ({ page }) => {
  const problems = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/'); await page.locator('#flagship').scrollIntoViewIfNeeded(); await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(1000);
  await page.goto('/about'); await page.locator('#site-header a.brand').click(); await expect(page).toHaveURL(/\/$/);
  expect(problems).toEqual([]);
});

test('vault editor renders formatting without parsing HTML; locked API is refused', async ({ page }) => {
  await signIn(page); await page.getByRole('button', { name: 'Vault' }).click();
  const setup = page.getByRole('button', { name: 'Create PIN' }); const unlock = page.getByRole('button', { name: 'Unlock' });
  await expect(setup.or(unlock)).toBeVisible();
  if (await setup.isVisible()) { await page.getByLabel('Account password').fill('correct horse battery staple'); await page.getByLabel('New Vault PIN').fill(PIN); await setup.click(); }
  else { await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await unlock.click(); }
  await page.getByRole('button', { name: 'New note' }).click();
  const editor = page.getByRole('textbox', { name: 'Rich text note editor' });
  // Markup typed as text must stay text, in the editor and in the sanitised preview.
  await editor.fill('bold <img src=x onerror=alert(1)>'); await editor.press('Control+A'); await page.getByRole('button', { name: 'Bold' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const view = page.locator('.note-preview');
  await expect(view.locator('b, strong')).toContainText('bold'); await expect(view.locator('img')).toHaveCount(0); await expect(editor.locator('img')).toHaveCount(0);
  await expect(view).toContainText('<img src=x');
  expect.soft(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: /Lock now/ }).click(); await expect(unlock).toBeVisible();
  expect((await page.request.get('/api/admin/vault/notes')).status()).toBe(423);
});

test('import: a non-zip upload is refused with a message', async ({ page }) => {
  await signIn(page); await page.getByRole('button', { name: 'Import' }).click();
  await page.getByLabel('Project archive (.zip)').setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await page.getByRole('button', { name: 'Inspect archive' }).click();
  await expect(page.locator('.msg.err')).toBeVisible();
});

for (const path of ['/privacy', '/terms']) {
  test(`visual: ${path} @mobile`, async ({ page }) => {
    await page.goto(path); await page.waitForLoadState('networkidle');
    await expect(page.locator('#main')).toHaveScreenshot(`${path.slice(1)}.png`, { maxDiffPixelRatio: 0.01 });
  });
}
