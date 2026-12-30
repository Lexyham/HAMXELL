import { test, expect } from '@playwright/test';

const csp = []; 
test.beforeEach(async ({ page }) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text()); });
  page.on('pageerror', (e) => csp.push('pageerror: ' + e.message));
});
test.afterAll(() => expect(csp, 'no CSP violations or page errors').toEqual([]));

async function adminLogin(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('owner publishes a project; visitor stars it and sends an inquiry; owner sees it with context; unpublish hides it', async ({ page, browser }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Atlas Router');
  await page.getByLabel('Slug').fill('atlas-router');
  await page.getByLabel('Summary (required to publish)').fill('A tiny routing engine built to be understood.');
  await page.getByLabel('Technologies (comma separated)').fill('node, postgres');
  await page.getByLabel(/Description/).fill('First paragraph.\n\nSecond paragraph <script>window.__xss=1</script>');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Atlas Router' })).toBeVisible();

  const anon = await (await browser.newContext()).newPage();
  await anon.goto('/projects/atlas-router'); await expect(anon).toHaveURL(/\/restricted\?next=/);

  await page.getByLabel('Visibility').selectOption('PUBLISHED');
  await page.getByLabel('Lifecycle status').selectOption('PROTOTYPE');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();

  await anon.goto('/projects');
  const card = anon.locator('.card', { hasText: 'Atlas Router' });
  await expect(card.locator('.badge')).toHaveText('Prototype');
  await card.getByRole('button', { name: 'Star Atlas Router' }).click();
  await expect(anon.locator('#star-count')).toHaveText('1');
  await anon.reload();
  await expect(anon.locator('#star-count')).toHaveText('1');
  await card.getByRole('link', { name: 'Atlas Router' }).click();
  await expect(anon.getByRole('heading', { level: 1, name: 'Atlas Router' })).toBeVisible();
  expect(await anon.evaluate(() => window.__xss)).toBeUndefined();
  await expect(anon.getByText('Second paragraph <script>')).toBeVisible();

  await anon.getByRole('button', { name: 'Request a similar build' }).click();
  await anon.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(anon.locator('[data-err="message"]')).not.toBeEmpty();
  await anon.getByLabel('Name').fill('Ada Lovelace');
  await anon.getByLabel('Email').fill('ada@example.com');
  await anon.getByLabel('What do you need?').fill('I would like something like this for my team.');
  await anon.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(anon.locator('#inq-status')).toContainText('Thanks');

  await page.getByRole('button', { name: 'Inquiries' }).click();
  await page.locator('.list .item', { hasText: 'Ada Lovelace' }).click();
  await expect(page.getByText('About:')).toContainText('Atlas Router');
  await page.getByLabel('Status', { exact: true }).selectOption('REPLIED');
  await expect(page.locator('.timeline')).toContainText('Status changed');
  await page.getByRole('button', { name: 'Dashboard' }).click();
  await expect(page.locator('.card', { hasText: 'Unread inquiries' }).locator('b')).toHaveText('0');

  await page.getByRole('button', { name: 'Projects' }).click();
  await page.locator('tr', { hasText: 'Atlas Router' }).getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Visibility').selectOption('DRAFT');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();
  await anon.goto('/projects/atlas-router'); await expect(anon).toHaveURL(/\/restricted\?next=/);
  await anon.goto('/projects'); await expect(anon.locator('main').getByText('Atlas Router')).toHaveCount(0);
});

test('admin API refuses anonymous access and /backdoor is noindex', async ({ request }) => {
  expect((await request.get('/api/admin/projects')).status()).toBe(401);
  const r = await request.get('/backdoor'); expect(r.headers()['x-robots-tag']).toMatch(/noindex/);
  expect(r.headers()['content-security-policy']).toContain("script-src 'self'");
});

test('wrong password shows a generic error', async ({ page }) => {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Invalid credentials.');
});

test('storefront basics: skip link, headers, landmarks, emblem @mobile', async ({ page }) => {
  const res = await page.goto('/');
  expect(res.headers()['content-security-policy']).toContain("default-src 'self'");
  expect(res.headers()['x-content-type-options']).toBe('nosniff');
  await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  const emblem = page.locator('.hero .emblem');
  await expect(page.getByRole('img', { name: 'HAMXELL emblem' })).toBeVisible();
  await expect(emblem.locator('.logo-h')).toHaveCount(4);
  await expect(emblem.locator('.logo-arc')).toHaveCount(4);
  await expect(emblem.locator('.core')).toHaveCount(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('unknown routes return a clean 404', async ({ request }) => {
  const nope = await request.get('/nope');
  expect(nope.status()).toBe(404);
  expect(nope.headers()['content-security-policy']).toContain("default-src 'self'");
  expect(nope.headers()['x-frame-options']).toBe('DENY');
  const post = await request.post('/projects', { data: 'a=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  expect(post.status()).toBe(405);
  expect(post.headers().allow).toBe('GET, HEAD');
  expect((await request.head('/')).status()).toBe(200);
  expect((await request.get('/api/v1/nope')).status()).toBe(404);
  expect((await request.get('/projects/does-not-exist')).url()).toContain('/restricted?next=');
});

test('§31 slice: cover upload, draft preview, publish, edit-after-publish refreshes the public page', async ({ page, browser }) => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await adminLogin(page);
  await page.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Cover Test'); await page.getByLabel('Slug').fill('cover-test');
  await page.getByLabel('Summary (required to publish)').fill('Checks the cover and preview flow.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Cover Test' })).toBeVisible();

  await page.locator('#cover').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.locator('#cover-note')).toContainText('Cover ready');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();

  await page.locator('#cover').setInputFiles({ name: 'evil.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload=alert(1)>') });
  await expect(page.getByText(/Only PNG, JPEG and WebP/)).toBeVisible();

  await page.getByRole('button', { name: 'Open draft preview' }).click();
  const popup = page.frameLocator('iframe[title="Draft preview"]');
  await expect(popup.getByRole('heading', { level: 1, name: 'Cover Test' })).toBeVisible();
  await expect(popup.getByText('Draft preview')).toBeVisible();
  await expect(popup.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(popup.locator('.hero-media img')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  const anon = await (await browser.newContext()).newPage();
  await anon.goto('/projects/cover-test'); await expect(anon).toHaveURL(/\/restricted\?next=/);

  await page.getByLabel('Visibility').selectOption('PUBLISHED'); await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();
  await anon.goto('/projects/cover-test');
  await expect(anon.locator('.hero-media img')).toBeVisible();
  expect(await anon.locator('.hero-media img').evaluate((i) => i.decode().then(() => true, () => false))).toBe(true);

  await page.getByLabel('Name').fill('Cover Test Renamed'); await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();
  await anon.reload(); await expect(anon.getByRole('heading', { level: 1, name: 'Cover Test Renamed' })).toBeVisible();
});
