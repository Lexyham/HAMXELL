import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });
const put = (c, path, o = {}) => c.put(`/api/admin/drafts/${path}`, { data: { title: 'Half typed', isPublished: true, tags: ['a'] }, baseRevision: null, expectedVersion: 0, ...o });

describe('content drafts (§15.2)', () => {
  it('saves, returns and discards a draft without touching live content', async () => {
    const c = client(t.app); await c.login();
    expect((await put(c, 'page/ABOUT')).status).toBe(200);
    expect((await (await c.get('/api/admin/drafts/page/ABOUT')).json()).data).toMatchObject({ version: 1, data: { title: 'Half typed' } });
    expect((await t.pool.query('select count(*)::int n from pages')).rows[0].n).toBe(0);
    expect((await t.app.request('/api/v1/pages/ABOUT')).status).toBe(404);
    expect((await c.del('/api/admin/drafts/page/ABOUT')).status).toBe(204);
    expect((await (await c.get('/api/admin/drafts/page/ABOUT')).json()).data).toBeNull();
  });
  it('refuses to overwrite a newer draft', async () => {
    const c = client(t.app); await c.login();
    await put(c, 'journal/new');
    expect((await put(c, 'journal/new', { expectedVersion: 1 })).status).toBe(200);
    for (const expectedVersion of [0, 1]) expect((await put(c, 'journal/new', { expectedVersion, data: { title: 'stale' } })).status).toBe(409);
    expect((await (await c.get('/api/admin/drafts/journal/new')).json()).data.data.title).toBe('Half typed');
  });
  it('requires the owner and a CSRF token, and validates input', async () => {
    expect((await client(t.app).get('/api/admin/drafts/page/ABOUT')).status).toBe(401);
    const c = client(t.app); await c.login();
    for (const bad of ['vault/new', 'page/new', 'project/abc']) expect((await put(c, bad)).status, bad).toBe(422);
    expect((await put(c, 'page/ABOUT', { data: { x: { nested: 1 } } })).status).toBe(422);
    c.setCsrf('wrong'); expect((await put(c, 'page/ABOUT')).status).toBe(403);
  });
});

describe('drafts for more content types', () => {
  it('saves and returns a draft for each new type', async () => {
    const c = client(t.app);
    await c.login();
    for (const type of ['capability', 'announcement', 'notification', 'redirect']) {
      const put = await c.put(`/api/admin/drafts/${type}/new`, { data: { title: 'Half done' }, baseRevision: null, expectedVersion: 0 });
      expect(put.status).toBeLessThan(300);
      expect((await (await c.get(`/api/admin/drafts/${type}/new`)).json()).data.data.title).toBe('Half done');
    }
  });
});
