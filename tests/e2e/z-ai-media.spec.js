import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('video frames are extracted and the text is applied only on request', async ({ page }) => {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=10', '-c:v', 'libvpx', '/tmp/ai-frames.webm']);
  const id = '00000000-0000-4000-8000-000000000001';
  let sent;
  await page.route('**/api/admin/media', (r) => r.fulfill({ json: { data: [{ id, mimeType: 'video/webm', altText: 'demo' }] } }));
  await page.route(`**/api/admin/media/${id}/raw`, (r) => r.fulfill({ body: readFileSync('/tmp/ai-frames.webm'), contentType: 'video/webm' }));
  await page.route('**/ai/analyze', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { data: { suggestion: 'A test pattern.', kind: 'video', provider: 'gemini', model: 'm', warnings: [] } } }); });
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Frame Probe'); await page.getByLabel('Slug').fill('frame-probe');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await page.getByText('Analyse a screenshot or video').click();
  await page.getByLabel('Image or video to analyse').selectOption(id);
  await page.getByRole('button', { name: 'Describe media' }).click();
  await expect(page.getByLabel('AI media description')).toHaveValue('A test pattern.');
  expect(sent.frames).toHaveLength(4);
  const description = page.getByLabel(/^Description \(/);
  await expect(description).toHaveValue('');
  await page.getByRole('button', { name: 'Add to description' }).click();
  await expect(description).toHaveValue('A test pattern.');
});
