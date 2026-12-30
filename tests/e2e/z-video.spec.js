import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const problems = [];
const watch = (page) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
};
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));

async function adminLogin(page) {
  await page.goto('/backdoor');
  const email = page.getByLabel('Email'); const dash = page.getByRole('heading', { name: 'Dashboard' });
  await email.or(dash).first().waitFor();
  if (await email.isVisible()) {
    await email.fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple'); await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(dash).toBeVisible();
}

test('owner uploads a video block; visitors get a player with a poster and ranged playback', async ({ page, request }) => {
  test.setTimeout(120_000); watch(page);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hx-e2e-vid-')); const file = path.join(dir, 'demo.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file]);
  const buffer = await fs.readFile(file); await fs.rm(dir, { recursive: true, force: true });

  await adminLogin(page);
  await page.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Video Demo'); await page.getByLabel('Slug').fill('video-demo');
  await page.getByLabel('Summary (required to publish)').fill('Shows a video walkthrough block.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Video Demo' })).toBeVisible();
  await page.getByLabel('Visibility').selectOption('PUBLISHED'); await page.getByRole('button', { name: 'Save changes' }).click();

  await page.getByLabel('Section heading').fill('Walkthrough'); await page.getByLabel('Block type').selectOption('video');
  await page.locator('input[type=file][name=file]').setInputFiles({ name: 'demo.mp4', mimeType: 'video/mp4', buffer });
  await page.getByLabel('Caption').first().fill('A two second demo');
  await page.getByRole('button', { name: 'Add section' }).click();
  await expect(page.getByText('Section added.')).toBeVisible({ timeout: 90_000 });

  await page.goto('/projects/video-demo');
  const video = page.locator('.video-player video');
  await expect(video).toHaveAttribute('poster', /\/media\//); await expect(video).toHaveAttribute('controls', '');
  await expect(page.locator('.video-player figcaption')).toHaveText('A two second demo');
  const src = await video.locator('source').getAttribute('src');
  const poster = await request.get(await video.getAttribute('poster')); expect(poster.status()).toBe(200);
  const part = await request.get(src, { headers: { range: 'bytes=0-63' } });
  expect(part.status()).toBe(206); expect((await part.body()).length).toBe(64);
  expect(part.headers()['content-type']).toBe('video/mp4');
  const canPlay = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"'));
  if (canPlay) {
    await video.evaluate((v) => { v.preload = 'metadata'; v.load(); });
    await expect.poll(() => video.evaluate((v) => v.duration), { timeout: 15_000 }).toBeGreaterThan(1);
  }
});
