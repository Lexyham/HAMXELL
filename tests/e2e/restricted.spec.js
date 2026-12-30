import { test, expect } from '@playwright/test';
import sharp from 'sharp';

const problems = [];
const watch = (page) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
};
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));

async function adminLogin(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

async function acknowledge(page) {
  const go = page.getByRole('button', { name: 'Continue' });
  await expect(go).toBeDisabled();
  await page.getByLabel(/responsible for my actions/).check();
  await page.getByLabel(/read and understood the risks/).check();
  await expect(go).toBeDisabled();
  await page.getByLabel(/at least 18/).check();
  await expect(go).toBeEnabled();
  await go.click();
}

test('owner restricts a project; visitors only reach it through the acknowledgment gate; leaving ends access', async ({ page, browser }) => {
  watch(page);
  await adminLogin(page);
  await page.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Forge Tool');
  await page.getByLabel('Slug').fill('forge-tool');
  await page.getByLabel('Summary (required to publish)').fill('A restricted prototype used to test the gate.');
  await page.getByLabel('Technologies (comma separated)').fill('node');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Forge Tool' })).toBeVisible();
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#2865F5' } }).png().toBuffer();
  await page.locator('#cover').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('#cover-note')).toContainText('Cover ready');
  await page.getByLabel('Visibility').selectOption('RESTRICTED');
  await page.getByLabel('Lifecycle status').selectOption('PROTOTYPE');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();

  const visitor = await browser.newContext(); const v = await visitor.newPage(); watch(v);
  await v.goto('/projects');
  await expect(v.locator('main').getByText('Forge Tool')).toHaveCount(0);
  await expect(v.getByRole('group', { name: 'Project collection' })).toBeVisible();

  await v.getByRole('link', { name: /Restricted projects, acknowledgment required/ }).click();
  await expect(v).toHaveURL(/\/restricted\?next=%2Frestricted%2Fprojects/);
  await expect(v.getByRole('heading', { name: 'Restricted collection' })).toBeVisible();
  await expect(v.locator('main').getByText('Forge Tool')).toHaveCount(0);
  await acknowledge(v);
  await expect(v).toHaveURL(/\/restricted\/projects$/);
  const filterPanel = v.locator('#restricted-filter-panel');
  await expect(filterPanel).not.toHaveAttribute('open', '');
  await expect(v.locator('#restricted-filters')).toBeHidden();
  await filterPanel.locator('summary').click();
  await expect(v.locator('#restricted-filters')).toBeVisible();
  const filterBounds = await v.locator('#restricted-filters').boundingBox();
  const viewportWidth = await v.evaluate(() => innerWidth);
  expect(filterBounds.x).toBeGreaterThanOrEqual(0);
  expect(filterBounds.x + filterBounds.width).toBeLessThanOrEqual(viewportWidth);
  await v.keyboard.press('Escape');
  await expect(v.locator('#restricted-filters')).toBeHidden();
  const card = v.locator('.card', { hasText: 'Forge Tool' });
  await expect(card).toBeVisible();
  await expect(card.locator('.badge').first()).toHaveText('Prototype');
  await expect(card.locator('[data-star-id]')).toHaveCount(0);
  await expect.poll(() => card.locator('img').evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);

  const coverSrc = await card.locator('img').getAttribute('src');
  const cookie = (await visitor.cookies()).find((c) => c.name === 'hxc_restricted_grant');
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', expires: -1 });
  expect(await v.evaluate(() => document.cookie)).not.toContain('hxc_restricted_grant');
  expect(await v.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/restricted_grant|Forge/);

  await card.getByRole('link', { name: 'Forge Tool' }).click();
  await expect(v.getByRole('heading', { level: 1, name: 'Forge Tool' })).toBeVisible();
  await expect(v.locator('[data-star-id]')).toHaveCount(0);
  await v.getByRole('button', { name: 'Request a similar build' }).click();
  await v.getByLabel('Name').fill('Grace Hopper');
  await v.getByLabel('Email').fill('grace@example.com');
  await v.getByLabel('What do you need?').fill('Interested in a custom build like this one.');
  await v.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(v.locator('#inq-status')).toContainText('Thanks');

  await page.getByRole('button', { name: 'Inquiries' }).click();
  await page.locator('.list .item', { hasText: 'Grace Hopper' }).click();
  await expect(page.getByText('About:')).toContainText('Forge Tool');

  const stranger = await browser.newContext(); const s = await stranger.newPage(); watch(s);
  const direct = await s.goto('/projects/forge-tool');
  expect(direct.url()).toMatch(/\/restricted\?next=%2Fprojects%2Fforge-tool/);
  expect(await s.content()).not.toContain('Forge Tool');
  const og = await s.locator('meta[property="og:title"]').getAttribute('content');
  expect(og).toBe('Restricted collection — HAMXELL');
  const media = await s.request.get(coverSrc);
  expect(media.status()).toBe(404);
  expect((await s.request.get('/api/v1/restricted/projects')).status()).toBe(403);
  await acknowledge(s);
  await expect(s).toHaveURL(/\/projects\/forge-tool$/);
  await expect(s.getByRole('heading', { level: 1, name: 'Forge Tool' })).toBeVisible();

  await v.goto('/restricted/projects');
  await v.getByRole('button', { name: 'Standard' }).click();
  await expect(v).toHaveURL(/\/projects$/);
  await v.goto('/restricted/projects');
  await expect(v).toHaveURL(/\/restricted\?next=/);
  expect((await v.request.get('/api/v1/restricted/projects')).status()).toBe(403);

  await v.getByRole('link', { name: 'Return to standard projects' }).click();
  await expect(v).toHaveURL(/\/projects$/);

  await page.getByRole('button', { name: 'Dashboard' }).click();
  const readGate = async () => (await (await page.request.get('/api/admin/dashboard')).json()).data.restrictedGate;
  await expect.poll(async () => (await readGate()).returnsToStandard).toBeGreaterThanOrEqual(2);
  const stats = await readGate();
  expect(stats.grantsIssued).toBe(2);
  expect(stats.warningPageViews).toBeGreaterThanOrEqual(2);
  expect(stats.switchActivations).toBeGreaterThanOrEqual(1);

  await page.getByRole('button', { name: 'Projects' }).click();
  await page.locator('tr', { hasText: 'Forge Tool' }).getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Visibility').selectOption('PUBLISHED');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();
  expect((await s.request.get('/api/v1/restricted/projects')).status()).toBe(403);
  await s.goto('/projects');
  await expect(s.locator('.card', { hasText: 'Forge Tool' })).toBeVisible();
});

test('the gate works with JavaScript disabled', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false }); const p = await ctx.newPage();
  await p.goto('/restricted?next=/restricted/projects');
  await p.getByRole('button', { name: 'Continue' }).click();
  await expect(p).toHaveURL(/\/restricted\?next=/);
  expect(await p.locator('input[name="responsibility"]:invalid').count()).toBe(1);
  await p.getByLabel(/responsible for my actions/).check();
  await p.getByLabel(/read and understood the risks/).check();
  await p.getByLabel(/at least 18/).check();
  await p.getByRole('button', { name: 'Continue' }).click();
  await expect(p).toHaveURL(/\/restricted\/projects$/);
  await ctx.close();
});

test('gate and collection pages have no horizontal overflow at 320, 360 and 390px', async ({ browser }) => {
  for (const width of [320, 360, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } }); const p = await ctx.newPage();
    for (const path of ['/projects', '/restricted']) {
      await p.goto(path);
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} at ${width}px`).toBe(true);
    }
    await ctx.close();
  }
});
