import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, ORIGIN } from '../helpers.js';

let t; let c;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); c = client(t.app); await c.login(); });

const json = async (r) => (await r.json()).data;
const make = async (slug, extra = {}) => json(await c.post('/api/admin/journal', { slug, title: slug, body: 'Body.', ...extra }));
const status = async (url, o) => (await t.app.request(url, o)).status;
const listed = async () => (await json(await t.app.request('/api/v1/journal'))).items.map((i) => i.slug);
const grant = async () => (await t.app.request('/api/v1/restricted/access', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ responsibility: true, risksRead: true, ageDeclaration: true }) })).headers.get('set-cookie').split(';')[0];

describe('journal visibility', () => {
  it('lists only published posts, opens unlisted by link and gates restricted ones', async () => {
    for (const s of ['DRAFT', 'UNLISTED', 'PUBLISHED', 'RESTRICTED']) await make(s.toLowerCase(), { publicationStatus: s });
    expect(await listed()).toEqual(['published']);
    expect(await status('/api/v1/journal/draft')).toBe(404);
    expect(await status('/api/v1/journal/unlisted')).toBe(200);
    expect(await status('/api/v1/journal/restricted')).toBe(404);
    expect(await status('/api/v1/restricted/journal/restricted')).toBe(403);
    const cookie = await grant();
    expect(await status('/api/v1/restricted/journal/restricted', { headers: { cookie } })).toBe(200);
    expect(await status('/api/v1/restricted/journal/draft', { headers: { cookie } })).toBe(404);
    for (const url of ['/journal/rss.xml', '/journal/feed.json', '/sitemap.xml']) {
      const text = await (await t.app.request(url)).text();
      for (const hidden of ['/journal/draft', '/journal/unlisted', '/journal/restricted']) expect(text).not.toContain(hidden);
    }
  });

  it('drops a post from the cached public API as soon as it is unpublished', async () => {
    const p = await make('live', { publicationStatus: 'PUBLISHED' });
    expect(await status('/api/v1/journal/live')).toBe(200);
    await c.patch(`/api/admin/journal/${p.id}`, { publicationStatus: 'DRAFT', expectedRevision: p.revision });
    expect(await status('/api/v1/journal/live')).toBe(404);
    expect(await listed()).toEqual([]);
  });

  it('will not let a reachable post be emptied, and locks its slug', async () => {
    const p = await make('kept', { publicationStatus: 'UNLISTED' });
    expect((await c.patch(`/api/admin/journal/${p.id}`, { body: ' ', expectedRevision: p.revision })).status).toBe(422);
    expect((await c.patch(`/api/admin/journal/${p.id}`, { slug: 'moved', expectedRevision: p.revision })).status).toBe(409);
  });
});

describe('journal preview and search', () => {
  it('previews a draft only for the session that asked', async () => {
    const p = await make('secret-draft');
    const { url } = await json(await c.post(`/api/admin/journal/${p.id}/preview-link`, {}));
    const api = `/api/v1${url}`;
    expect((await c.get(api)).status).toBe(200);
    expect(await status(api)).toBe(404);
    const other = client(t.app); await other.login();
    expect((await other.get(api)).status).toBe(404);
    expect((await c.get(api.replace(/sig=.{4}/, 'sig=0000'))).status).toBe(404);
  });

  it('searches, filters and treats wildcards literally', async () => {
    await make('alpha', { tags: ['css'] });
    await make('beta', { publicationStatus: 'PUBLISHED' });
    const slugs = async (q) => (await json(await c.get(`/api/admin/journal?${q}`))).map((p) => p.slug);
    expect(await slugs('q=css')).toEqual(['alpha']);
    expect(await slugs('status=PUBLISHED')).toEqual(['beta']);
    expect(await slugs('sort=title')).toEqual(['alpha', 'beta']);
    expect(await slugs('q=%25')).toEqual([]);
  });
});
