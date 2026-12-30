import { test, expect, request as playwrightRequest } from '@playwright/test';

test('public pages are cached, never for credentials, and admin edits flush them', async ({ baseURL }) => {
  const anon = await playwrightRequest.newContext({ baseURL });
  const owner = await playwrightRequest.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const login = await owner.post('/api/admin/auth/login', { data: { email: 'owner@hamxell.test', password: 'correct horse battery staple' } });
  const headers = { 'x-csrf-token': (await login.json()).data.csrfToken };
  const get = async (path, h) => { const r = await anon.get(path, { headers: h, maxRedirects: 0 }); return { status: r.status(), cache: r.headers()['x-cache'], control: r.headers()['cache-control'], text: await r.text() }; };

  const made = (await (await owner.post('/api/admin/projects', { headers, data: { name: 'Cachecheck', slug: 'cachecheck', summary: 'First summary.' } })).json()).data;
  const patch = async (version, data) => (await (await owner.patch(`/api/admin/projects/${made.id}`, { headers, data: { ...data, expectedVersion: version } })).json()).data;
  const live = await patch(made.version, { publicationStatus: 'PUBLISHED' });

  expect((await get('/projects/cachecheck')).cache).toBe('MISS');
  expect((await get('/projects/cachecheck')).cache).toBe('HIT');
  const credentialed = await get('/projects/cachecheck', { cookie: 'x=1' });
  expect([credentialed.cache, credentialed.control]).toEqual([undefined, 'private, no-store']);

  const edited = await patch(live.version, { summary: 'Second summary.' });
  const after = await get('/projects/cachecheck');
  expect(after.cache).toBe('MISS');
  expect(after.text).toContain('Second summary.');

  await patch(edited.version, { publicationStatus: 'RESTRICTED' });
  const gated = await get('/projects/cachecheck');
  expect(gated.text).not.toContain('Second summary.');
  expect(gated.cache).not.toBe('HIT');
  expect((await get('/projects')).text).not.toContain('Cachecheck');
  await anon.dispose(); await owner.dispose();
});
