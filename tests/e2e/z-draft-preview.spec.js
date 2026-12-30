import { test, expect } from '@playwright/test';
import sharp from 'sharp';

test('draft preview page and media need the signed-in owner', async ({ page, browser, baseURL }) => {
  const origin = { origin: baseURL };
  const login = await page.request.post('/api/admin/auth/login', { headers: origin, data: { email: 'owner@hamxell.test', password: 'correct horse battery staple' } });
  const headers = { ...origin, 'x-csrf-token': (await login.json()).data.csrfToken };
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#123456' } }).png().toBuffer();
  const media = await (await page.request.post('/api/admin/media?alt=cover', { headers: { ...headers, 'content-type': 'image/png' }, data: png })).json();
  const project = await (await page.request.post('/api/admin/projects', { headers, data: { name: 'Secret Draft', slug: 'secret-draft-e2e', summary: 'Not yet public.', coverMediaId: media.data.id } })).json();
  const link = await (await page.request.post(`/api/admin/projects/${project.data.id}/preview-link`, { headers })).json();

  await page.goto(link.data.url);
  await expect(page.getByRole('heading', { name: 'Secret Draft' })).toBeVisible();
  const cover = page.locator(`img[src^="/media/${media.data.id}"]`).first();
  await expect.poll(() => cover.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

  const anon = await browser.newContext({ baseURL });
  const other = await anon.newPage();
  expect((await other.goto(link.data.url)).status()).toBe(404);
  await expect(other.getByText('Secret Draft')).toHaveCount(0);
  expect((await other.request.get(`/media/${media.data.id}`)).status()).toBe(404);
  await anon.close();
});
