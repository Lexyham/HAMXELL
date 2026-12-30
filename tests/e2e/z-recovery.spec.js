import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import pg from 'pg';
import { hash } from '@node-rs/argon2';

const DB = 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_test';
const SECOND = { email: 'reset-owner@hamxell.test', password: 'the original long passphrase' };
const problems = [];
const watch = (page) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
};
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));
test.describe.configure({ mode: 'serial' });

async function withDb(fn) { const c = new pg.Client({ connectionString: DB }); await c.connect(); try { return await fn(c); } finally { await c.end(); } }
async function seedSecondOwner() {
  await withDb(async (c) => {
    await c.query('delete from users where email = $1', [SECOND.email]);
    await c.query(`insert into users (email, password_hash, role) values ($1, $2, 'OWNER')`, [SECOND.email, await hash(SECOND.password)]);
  });
}
async function issueToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  await withDb((c) => c.query(`insert into password_resets (user_id, token_hash, expires_at) select id, $1, now() + interval '30 minutes' from users where email = $2`, [crypto.createHash('sha256').update(token).digest('hex'), SECOND.email]));
  return token;
}

test('forgot-password form gives the same answer whatever the address', async ({ page }) => {
  watch(page); await page.goto('/backdoor');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Owner email').fill('nobody@hamxell.test');
  await page.getByRole('button', { name: 'Email me a reset link' }).click();
  await expect(page.getByText(/If that is the owner address and email sending is set up/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('a reset link sets a new password, clears the token from the address bar, and works only once', async ({ page }) => {
  watch(page); await seedSecondOwner();
  const token = await issueToken();
  await page.goto(`/backdoor/#reset=${token}`);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  expect(page.url()).not.toContain(token);
  await page.getByLabel('New password (12+ characters)').fill('short');
  await expect(page.getByLabel('New password (12+ characters)')).toHaveJSProperty('validity.tooShort', true);
  await page.getByLabel('New password (12+ characters)').fill('a replacement long passphrase');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Email').fill(SECOND.email); await page.getByLabel('Password').fill(SECOND.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Invalid credentials.')).toBeVisible();
  await page.getByLabel('Password').fill('a replacement long passphrase');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  await page.goto(`/backdoor/#reset=${token}`);
  await page.getByLabel('New password (12+ characters)').fill('yet another long passphrase');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText(/invalid, already used, or expired/)).toBeVisible();
  await withDb((c) => c.query('delete from users where email = $1', [SECOND.email]));
});

test('owner creates a redirect in the admin and visitors are sent to the new address', async ({ page, request }) => {
  watch(page);
  await page.goto('/backdoor');
  const email = page.getByLabel('Email'); const dash = page.getByRole('heading', { name: 'Dashboard' });
  await email.or(dash).first().waitFor();
  if (await email.isVisible()) { await email.fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple'); await page.getByRole('button', { name: 'Sign in' }).click(); }
  await expect(dash).toBeVisible();
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Content', exact: true }).click();
  await page.getByRole('tab', { name: 'Redirects' }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Old address (for example /projects/old-name)').fill('/old-journal');
  await page.getByLabel('New address (/path or a full https:// URL)').fill('/journal');
  await page.getByLabel('Note (why this exists)').fill('renamed in the e2e test');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.getByLabel('Old address (for example /projects/old-name)').fill('/api/x');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/platform/)).toBeVisible();
  await page.getByLabel('Old address (for example /projects/old-name)').fill('/old-journal');
  const raw = await request.get('/old-journal', { maxRedirects: 0 });
  expect(raw.status()).toBe(301); expect(raw.headers().location).toBe('/journal');
  await page.goto('/old-journal');
  await expect(page).toHaveURL(/\/journal$/);
});
