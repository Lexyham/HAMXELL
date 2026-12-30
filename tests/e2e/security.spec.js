import { test, expect } from '@playwright/test';
import { totpAt } from '../../server/src/core/crypto.js';
import { loadConfig } from '../../server/src/config/index.js';
import { createDb } from '../../server/src/database/client.js';
import { createAuthService } from '../../server/src/modules/auth/auth.service.js';

const URL_DB = 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_test';
const PASS = 'correct horse battery staple';
const problems = [];
test.beforeEach(async ({ page }) => { page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(e.message)); });
test.afterAll(() => expect(problems).toEqual([]));

async function login(page, extra) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill(PASS);
  await page.getByRole('button', { name: 'Sign in' }).click();
  if (extra) { await expect(page.getByLabel('Authenticator or recovery code')).toBeVisible(); await page.getByLabel('Authenticator or recovery code').fill(extra); await page.getByRole('button', { name: 'Sign in' }).click(); }
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('enable 2FA, see recovery codes once, then sign in with a code and with a recovery code', async ({ page, browser }) => {
  try {
    await login(page);
    await page.getByRole('button', { name: 'Security' }).click();
    await page.getByRole('button', { name: 'Enable two-factor' }).click();
    const secret = (await page.getByLabel('Authenticator key').textContent()).trim();
    await page.getByLabel('6-digit code').fill('000000'); await page.getByRole('button', { name: 'Confirm and enable' }).click();
    await expect(page.getByRole('status').first()).toContainText(/Invalid code/);
    await page.getByLabel('6-digit code').fill(totpAt(secret)); await page.getByRole('button', { name: 'Confirm and enable' }).click();
    const codes = (await page.getByLabel('Recovery codes').textContent()).trim().split('\n');
    expect(codes).toHaveLength(10); for (const c of codes) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await expect(page.getByText('Enabled. 10 recovery codes remaining.')).toBeVisible();
    await expect(page.getByLabel('Recovery codes')).toHaveCount(0);

    const a = await (await browser.newContext()).newPage(); a.on('pageerror', (e) => problems.push(e.message));
    await login(a, totpAt(secret, Date.now() + 30_000));
    const b = await (await browser.newContext()).newPage();
    await login(b, codes[0]);
    await b.getByRole('button', { name: 'Security' }).click(); await expect(b.getByText('Enabled. 9 recovery codes remaining.')).toBeVisible();
    const c = await (await browser.newContext()).newPage(); await c.goto('/backdoor');
    await c.getByLabel('Email').fill('owner@hamxell.test'); await c.getByLabel('Password').fill(PASS); await c.getByRole('button', { name: 'Sign in' }).click();
    await c.getByLabel('Authenticator or recovery code').fill(codes[0]); await c.getByRole('button', { name: 'Sign in' }).click();
    await expect(c.getByRole('alert')).toHaveText('Invalid credentials.');
  } finally {
    const cfg = loadConfig({ NODE_ENV: 'test', DATABASE_URL: URL_DB }); const { db, close } = createDb(URL_DB);
    await createAuthService({ db, config: cfg }).resetOwnerAccess('owner@hamxell.test', PASS, { disableTotp: true }); await close();
  }
});
