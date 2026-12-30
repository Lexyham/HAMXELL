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


const step = (page, name) => page.getByRole('navigation', { name: 'Project steps' }).getByRole('button', { name }).click();

test('studio: create, add cover and content, publish, unpublish', async ({ page, browser }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: 'Projects' }).first().click();
  await page.getByRole('button', { name: 'Add Project' }).click();
  await page.getByLabel('Project name').fill('Studio Demo');
  await page.getByLabel('Summary (required to publish)').fill('Made in the studio.');
  await page.getByLabel('Description', { exact: true }).fill('A real description.');
  await step(page, /Review/);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Studio Demo', level: 1 })).toBeVisible();

  await step(page, /Media/);
  await page.locator('#cover').setInputFiles('/tmp/c.png');
  await page.getByRole('button', { name: 'Preview cover image' }).click();
  await page.getByRole('button', { name: 'Close' }).click();

  await step(page, /Content/);
  await page.locator('.tools label').filter({ hasText: /^Heading$/ }).first().locator('input').fill('How it works');
  await page.getByRole('button', { name: /Add section/i }).click();
  await expect(page.getByText('How it works').first()).toBeVisible();

  await step(page, /Review/);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();
  const anon = await (await browser.newContext()).newPage();
  expect((await anon.goto('/projects/studio-demo')).status()).toBe(200);
  await expect(anon.getByRole('heading', { name: 'Studio Demo' })).toBeVisible();

  await page.getByRole('button', { name: 'Projects' }).first().click();
  await page.getByRole('row', { name: /Studio Demo/ }).getByRole('button', { name: 'Edit' }).click();
  await step(page, /Review/);
  await page.getByText('More actions').click();
  await page.getByRole('button', { name: 'Unpublish' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();
  await anon.goto('/projects/studio-demo');
  await expect(anon).toHaveURL(/restricted/);
});

test('studio: ZIP import creates one draft and a re-import does not duplicate', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: 'Projects' }).first().click();
  const run = async () => {
    await page.getByRole('button', { name: 'Add Project' }).click();
    await page.getByRole('button', { name: 'Import from a source' }).click();
    await page.getByLabel('Import source type').selectOption('ARCHIVE');
    await page.getByLabel('Project archive (.zip)').setInputFiles('/tmp/demo.zip');
    await page.getByRole('button', { name: 'Inspect source' }).click();
  };
  await run();
  await page.locator('.ps-review').waitFor();
  for (const b of await page.locator('.ps-review').getByRole('button', { name: 'Accept' }).all()) await b.click();
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.locator('[name=description]')).toHaveValue(/imported from an archive/);
  await page.getByRole('button', { name: 'Projects' }).first().click();
  await run();
  await expect(page.getByText('Nothing has changed since the last import.')).toBeVisible();
  await page.getByRole('button', { name: 'Projects' }).first().click();
  await expect(page.getByRole('row', { name: /zip.demo/i })).toHaveCount(1);
});
