import { test, expect } from '@playwright/test';
import zlib from 'node:zlib';

const PIN = '482915'; const SECRET = 'sk_live_E2E_SECRET_VALUE_9876';

function zipFixture(name, text) {
  const fileName = Buffer.from(name); const data = Buffer.from(text); const compressed = zlib.deflateRawSync(data); const crc = zlib.crc32(data);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 6); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(fileName.length, 28); central.writeUInt32LE(0, 42);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + fileName.length, 12); end.writeUInt32LE(local.length + fileName.length + compressed.length, 16);
  return Buffer.concat([local, fileName, compressed, central, fileName, end]);
}
function wavFixture() {
  const rate = 8000; const samples = rate; const out = Buffer.alloc(44 + samples * 2); out.write('RIFF', 0); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 9000), 44 + i * 2);
  return out;
}
const problems = [];
test.beforeEach(async ({ page }) => { page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(e.message)); });
test.afterAll(() => expect(problems).toEqual([]));

async function openVault(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Vault', exact: true }).click();
}

const openSecrets = async (page) => { const s = page.locator('[data-sec="secrets"]'); if (!await s.getAttribute('open').then((v) => v !== null)) await s.locator('summary').click(); };

test.describe.serial('Developer Vault in a real browser', () => {
  test('first-time PIN setup, masked secret, double-click reveal needs PIN, plaintext never persists', async ({ page }) => {
    await openVault(page);
    await page.getByLabel('Account password').fill('correct horse battery staple'); await page.getByLabel('New Vault PIN').fill(PIN);
    await page.getByRole('button', { name: 'Create PIN' }).click();
    await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();

    await page.getByRole('button', { name: 'New note' }).click();
    await page.getByLabel('Title').fill('Stripe keys');
    await page.getByRole('button', { name: 'Save note' }).click(); await expect(page.getByText('Saved.')).toBeVisible();
    await expect(page.getByText('Version history (1)')).toBeVisible();
    await openSecrets(page).then(() => page.getByRole('tab', { name: /PROD/ }).click()); await expect(page.getByRole('tab', { name: /PROD/ })).toHaveAttribute('aria-selected', 'true');
    await page.getByLabel('New secret label').fill('Live API key'); await page.getByLabel('New secret value').fill(SECRET);
    await page.getByRole('button', { name: 'Add to PROD' }).click();
    await expect(page.locator('.secret strong', { hasText: 'Live API key' })).toBeVisible();

    const mask = page.locator('.mask'); await expect(mask).toHaveText('••••••••');
    expect(await page.content()).not.toContain(SECRET);
    await page.getByRole('tab', { name: /DEV/ }).click(); await expect(page.getByText('No DEV secrets.')).toBeVisible();
    await openSecrets(page).then(() => page.getByRole('tab', { name: /PROD/ }).click()); await expect(page.getByRole('tab', { name: /PROD/ })).toHaveAttribute('aria-selected', 'true');

    await mask.dblclick(); await page.getByLabel('Vault PIN', { exact: true }).fill('000000'); await page.getByRole('button', { name: 'Authorize' }).click();
    await expect(page.getByText('Incorrect PIN.')).toBeVisible(); await expect(mask).toHaveText('••••••••');
    await mask.dblclick(); await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
    await expect(page.locator('.mask.shown')).toHaveText(SECRET);

    const leaks = await page.evaluate((v) => ({ ls: JSON.stringify({ ...localStorage }).includes(v), ss: JSON.stringify({ ...sessionStorage }).includes(v),
      attr: [...document.querySelectorAll('*')].some((e) => [...e.attributes].some((a) => a.value.includes(v))), cookie: document.cookie.includes(v) }), SECRET);
    expect(leaks).toEqual({ ls: false, ss: false, attr: false, cookie: false });
  });

  test('rich text, document extraction, ZIP browsing and audio waveform', async ({ page }) => {
    await openVault(page);
    await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Unlock' }).click();
    await page.locator('.list .item', { hasText: 'Stripe keys' }).click();
    const editor = page.getByRole('textbox', { name: 'Rich text note editor' });
    await editor.fill('Rich text formatting works'); await editor.press('Control+A'); await page.getByRole('button', { name: 'Formatting', exact: true }).click(); await page.getByRole('button', { name: 'Bold' }).click();
    await expect(editor.locator('b, strong')).toHaveText('Rich text formatting works');
    await page.getByRole('button', { name: 'Save note' }).click(); await expect(page.getByText('Saved.')).toBeVisible();

    await page.getByRole('button', { name: 'Attach files' }).click(); const picker = page.getByLabel('Add files or import audio');
    await picker.setInputFiles({ name: 'extract-me.txt', mimeType: 'text/plain', buffer: Buffer.from('Document extraction verified') });
    await page.getByRole('button', { name: 'Extract text' }).click(); await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
    await expect(page.locator('.vault-extracted-text')).toContainText('Document extraction verified');

    await picker.setInputFiles({ name: 'bundle.zip', mimeType: 'application/zip', buffer: zipFixture('docs/readme.txt', 'ZIP extraction verified') });
    await page.getByRole('button', { name: 'Browse ZIP' }).click(); await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
    const archive = page.getByRole('dialog', { name: /Archive: bundle.zip/ }); await expect(archive).toContainText('docs/readme.txt');
    await archive.getByRole('button', { name: 'Extract text' }).click(); await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
    await expect(page.locator('.vault-extracted-text')).toContainText('ZIP extraction verified');

    await picker.setInputFiles({ name: 'wave.wav', mimeType: 'audio/wav', buffer: wavFixture() });
    await page.getByRole('button', { name: 'Play + waveform' }).click(); await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
    await expect(page.locator('canvas.vault-waveform')).toBeVisible(); await expect(page.locator('audio')).toBeVisible();
  });

  test('locks the moment the tab is hidden and the secret is gone from the page', async ({ page }) => {
    await openVault(page);
    await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Unlock' }).click();
    await page.locator('.list .item', { hasText: 'Stripe keys' }).click(); await openSecrets(page).then(() => page.getByRole('tab', { name: /PROD/ }).click()); await expect(page.getByRole('tab', { name: /PROD/ })).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('.mask')).toBeVisible();
    await page.locator('.mask').dblclick(); await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
    await expect(page.locator('.mask.shown')).toHaveText(SECRET);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await expect(page.getByText('The Vault is locked.')).toBeVisible();
    expect(await page.content()).not.toContain(SECRET);
    expect((await page.request.get('/api/admin/vault/notes')).status()).toBe(423);
  });

  test('auto-locks after 3 minutes of inactivity (fake clock)', async ({ page }) => {
    await page.clock.install();
    await openVault(page);
    await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
    await page.clock.fastForward(181_000);
    await expect(page.getByText('The Vault is locked.')).toBeVisible();
  });

  test('leaving the Vault tab locks it; wrong PIN is refused', async ({ page }) => {
    await openVault(page);
    await page.getByLabel('Vault PIN', { exact: true }).fill('111111'); await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('alert').or(page.locator('.msg.err'))).toContainText('Incorrect PIN');
    await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
    await page.getByRole('button', { name: 'Dashboard' }).click(); await page.getByRole('button', { name: 'Vault', exact: true }).click();
    await expect(page.getByText('The Vault is locked.')).toBeVisible();
  });
});
