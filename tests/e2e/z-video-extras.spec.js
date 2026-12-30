import { test, expect, request as playwrightRequest } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test.use({ reducedMotion: 'no-preference' });

test('published video gets caption tracks and a hover preview', async ({ page, baseURL, browser }) => {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=15', '-t', '2', '-pix_fmt', 'yuv420p', '/tmp/hxc-preview.mp4']);
  const owner = await playwrightRequest.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const login = await owner.post('/api/admin/auth/login', { data: { email: 'owner@hamxell.test', password: 'correct horse battery staple' } });
  const headers = { 'x-csrf-token': (await login.json()).data.csrfToken };
  const up = await owner.post('/api/admin/media/video?alt=clip', { headers: { ...headers, 'content-type': 'video/mp4' }, data: readFileSync('/tmp/hxc-preview.mp4') });
  const mediaId = (await up.json()).data.id;
  await expect.poll(async () => (await (await owner.get(`/api/admin/media/${mediaId}`)).json()).data.processingStatus, { timeout: 20000 }).toBe('READY');
  const p = (await (await owner.post('/api/admin/projects', { headers, data: { name: 'Previewed', slug: 'previewed', summary: 'Has video.' } })).json()).data;
  expect((await owner.post(`/api/admin/projects/${p.id}/sections`, { headers, data: { heading: 'Demo', blockType: 'video', data: { mediaId } } })).status()).toBe(201);
  const fresh = (await (await owner.get(`/api/admin/projects/${p.id}`)).json()).data;
  expect((await owner.patch(`/api/admin/projects/${p.id}`, { headers, data: { isFeatured: true, publicationStatus: 'PUBLISHED', expectedVersion: fresh.version ?? p.version } })).status()).toBe(200);
  expect((await owner.put(`/api/admin/media/${mediaId}/captions`, { headers, data: { lang: 'en', label: 'English', vtt: 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n' } })).status()).toBe(204);

  await page.goto('/projects/previewed');
  await expect(page.locator('.video-player track[srclang=en]')).toHaveCount(1);

  await page.goto('/');
  const card = page.locator('a.flag-card[href="/projects/previewed"]');
  await card.hover();
  await expect(page.locator('.preview-video')).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(page.locator('.preview-video')).toHaveCount(0);

  const calm = await browser.newPage({ baseURL, reducedMotion: 'reduce' });
  await calm.goto('/');
  await calm.locator('a.flag-card[href="/projects/previewed"]').hover();
  await calm.waitForTimeout(600);
  await expect(calm.locator('.preview-video')).toHaveCount(0);
  await calm.close(); await owner.dispose();
});
