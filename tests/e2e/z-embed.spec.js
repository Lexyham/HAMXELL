import { test, expect } from '@playwright/test';

test('a preview loads only from the allowed domain, sandboxed, under a per-project CSP', async ({ page }) => {
  await page.route('https://demo.example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Demo app</h1>' }));
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Embed Probe'); await page.getByLabel('Slug').fill('embed-probe');
  await page.getByLabel('Summary (required to publish)').fill('A probe.');
  await page.getByLabel(/^Description \(/).fill('A probe project.');
  await page.getByLabel(/^Live preview address/).fill('https://demo.example.com/app');
  await page.getByLabel(/^Allowed preview domains/).fill('demo.example.com');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Embed Probe' })).toBeVisible();
  await page.getByLabel('Visibility').selectOption('PUBLISHED'); await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Saved \(version/)).toBeVisible();

  const res = await page.goto('/projects/embed-probe');
  expect(res.headers()['content-security-policy']).toContain('frame-src https://demo.example.com');
  await page.getByRole('button', { name: /Load preview/ }).click();
  await expect(page.frameLocator('iframe[title="Live preview"]').getByRole('heading', { name: 'Demo app' })).toBeVisible();
  await expect(page.locator('iframe[title="Live preview"]')).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  expect((await page.goto('/projects')).headers()['content-security-policy']).toContain("frame-src 'none'");
});
