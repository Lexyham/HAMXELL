import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';

let t; let c;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); c = client(t.app); await c.login(); });

async function make(slug, extra = {}, state = 'PUBLISHED') {
  const res = await c.post('/api/admin/projects', projectBody({ name: slug, slug, ...extra }));
  expect(res.status).toBe(201);
  const p = (await res.json()).data;
  if (state === 'DRAFT') return p;
  const u = await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: state, expectedVersion: p.version });
  expect(u.status).toBe(200);
  return (await u.json()).data;
}
const list = async (qs) => (await (await t.app.request(`/api/v1/projects?${new URLSearchParams(qs)}`)).json()).data;
const slugs = async (qs) => (await list(qs)).items.map((p) => p.slug).sort();

describe('description search (HB-012b)', () => {
  it('matches the description, ignoring case', async () => {
    await make('tides', { description: 'Plots Bathymetry soundings.' });
    await make('other');
    expect(await slugs({ q: 'bathymetry' })).toEqual(['tides']);
  });
  it('treats wildcards and SQL as plain text', async () => {
    await make('percent', { description: '100% offline' });
    await make('plain', { description: '100 offline' });
    expect(await slugs({ q: '100%' })).toEqual(['percent']);
    expect(await slugs({ q: "'; drop table projects; --" })).toEqual([]);
    expect(await slugs({ q: '_' })).toEqual([]);
  });
});

describe('keyword search (HB-012c)', () => {
  it('is independent of general search', async () => {
    await make('by-keyword', { keywords: ['geophysics'] });
    await make('by-description', { description: 'geophysics toolkit' });
    expect(await slugs({ keyword: 'GEOPHYS' })).toEqual(['by-keyword']);
    expect(await slugs({ q: 'geophysics' })).toEqual(['by-description']);
    expect(await slugs({ keyword: 'geophysics', q: 'toolkit' })).toEqual([]);
  });
  it('matches single keywords, not the stored JSON text', async () => {
    await make('ab', { keywords: ['alpha', 'beta'] });
    expect(await slugs({ keyword: 'alpha", "beta' })).toEqual([]);
    expect(await slugs({ keyword: '[' })).toEqual([]);
  });
  it('works with filters, sorting and pagination', async () => {
    await make('b-one', { keywords: ['map'], category: 'gis' });
    await make('a-two', { keywords: ['map'], category: 'gis' });
    await make('c-three', { keywords: ['map'], category: 'web' });
    const first = await list({ keyword: 'map', category: 'gis', sort: 'alpha', limit: '1' });
    expect([first.total, first.items[0].slug]).toEqual([2, 'a-two']);
    const second = await list({ keyword: 'map', category: 'gis', sort: 'alpha', limit: '1', cursor: first.nextCursor });
    expect([second.items[0].slug, second.nextCursor]).toEqual(['b-one', null]);
  });
  it('never returns or counts hidden projects', async () => {
    const data = { keywords: ['secret'], description: 'secretive' };
    await make('open', data);
    for (const state of ['DRAFT', 'UNLISTED', 'RESTRICTED']) await make(state.toLowerCase(), data, state);
    await make('archived', { ...data, lifecycleStatus: 'ARCHIVED' });
    const gone = await make('deleted', data);
    await c.del(`/api/admin/projects/${gone.id}`); t.cache.clear();
    for (const qs of [{ keyword: 'secret' }, { q: 'secretive' }]) {
      const res = await list(qs);
      expect([res.total, res.items.map((p) => p.slug)]).toEqual([1, ['open']]);
    }
    expect((await t.app.request('/api/v1/restricted/projects?keyword=secret')).status).toBeGreaterThanOrEqual(401);
  });
  it('ignores blank input and refuses malformed input', async () => {
    await make('open');
    expect(await slugs({ q: '   ', keyword: '' })).toEqual(['open']);
    for (const qs of ['keyword=%00', 'q=%00', `keyword=${'x'.repeat(81)}`, 'category=%00']) {
      expect((await t.app.request(`/api/v1/projects?${qs}`)).status, qs).toBe(422);
    }
  });
  it('is saved, versioned and validated through the admin API', async () => {
    const p = await make('kw', { keywords: ['one'] }, 'DRAFT');
    expect(p.keywords).toEqual(['one']);
    const u = (await (await c.patch(`/api/admin/projects/${p.id}`, { keywords: ['two'], expectedVersion: p.version })).json()).data;
    expect(u.keywords).toEqual(['two']);
    const revisions = (await (await c.get(`/api/admin/projects/${p.id}/revisions`)).json()).data;
    expect(revisions.length).toBeGreaterThan(1);
    expect((await c.patch(`/api/admin/projects/${p.id}`, { keywords: [''], expectedVersion: u.version })).status).toBe(422);
  });
});
