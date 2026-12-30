import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, ORIGIN } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const mk = async (c, o = {}) => (await (await c.post('/api/admin/projects', projectBody(o))).json()).data;
const setStatus = async (c, p, publicationStatus) => (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus, expectedVersion: p.version })).json()).data;
const rel = (o = {}) => ({ version: '1.0.0', releasedAt: '2026-11-01T10:00:00Z', title: 'First release', featuresAdded: ['Search'], visibility: 'PUBLIC_CHANGELOG', ...o });
const releases = (c, p, body) => c.post(`/api/admin/projects/${p.id}/releases`, body);
const sections = (c, p, body) => c.post(`/api/admin/projects/${p.id}/sections`, body);

describe('project releases (§3.5, §3.6)', () => {
  it('requires an admin session', async () => {
    const c = await admin(); const p = await mk(c);
    const anon = client(t.app);
    expect((await releases(anon, p, rel())).status).toBe(401);
    expect((await anon.get(`/api/admin/projects/${p.id}/releases`)).status).toBe(401);
  });

  it('creates, lists, edits with optimistic locking, and soft-deletes a release', async () => {
    const c = await admin(); const p = await mk(c);
    const r = await releases(c, p, rel()); expect(r.status).toBe(201);
    const created = (await r.json()).data; expect(created.revision).toBe(1);
    expect((await (await c.get(`/api/admin/projects/${p.id}/releases`)).json()).data).toHaveLength(1);
    const ok = await c.patch(`/api/admin/projects/${p.id}/releases/${created.id}`, { title: 'Renamed', expectedRevision: 1 });
    expect(ok.status).toBe(200); expect((await ok.json()).data.revision).toBe(2);
    const stale = await c.patch(`/api/admin/projects/${p.id}/releases/${created.id}`, { title: 'Stale', expectedRevision: 1 });
    expect(stale.status).toBe(409); expect((await stale.json()).error.code).toBe('REVISION_CONFLICT');
    expect((await c.del(`/api/admin/projects/${p.id}/releases/${created.id}`)).status).toBe(204);
    expect((await (await c.get(`/api/admin/projects/${p.id}/releases`)).json()).data).toHaveLength(0);
    expect((await c.del(`/api/admin/projects/${p.id}/releases/${created.id}`)).status).toBe(404);
  });

  it('rejects duplicate versions per project but allows reuse after deletion and across projects', async () => {
    const c = await admin(); const a = await mk(c); const b = await mk(c, { name: 'Beta', slug: 'beta' });
    const first = (await (await releases(c, a, rel())).json()).data;
    const dup = await releases(c, a, rel()); expect(dup.status).toBe(409); expect((await dup.json()).error.code).toBe('VERSION_TAKEN');
    expect((await releases(c, b, rel())).status).toBe(201);
    await c.del(`/api/admin/projects/${a.id}/releases/${first.id}`);
    expect((await releases(c, a, rel())).status).toBe(201);
  });

  it('validates input strictly, including unknown fields, bad dates, versions and media', async () => {
    const c = await admin(); const p = await mk(c);
    for (const bad of [rel({ version: '' }), rel({ version: 'v 1' }), rel({ releasedAt: 'yesterday' }), rel({ visibility: 'EVERYONE' }), rel({ title: '' }), { ...rel(), surprise: true }]) {
      expect((await releases(c, p, bad)).status).toBe(422);
    }
    const unknownMedia = await releases(c, p, rel({ mediaIds: ['3f0c2b5e-0000-4000-8000-000000000000'] }));
    expect(unknownMedia.status).toBe(422);
    expect((await c.get('/api/admin/projects/not-a-uuid/releases')).status).toBe(404);
    expect((await releases(c, { id: '3f0c2b5e-0000-4000-8000-000000000000' }, rel())).status).toBe(404);
  });

  it('shows releases on the project page according to visibility, never private ones', async () => {
    const c = await admin(); let p = await mk(c); p = await setStatus(c, p, 'PUBLISHED');
    await releases(c, p, rel({ version: '1.0.0', visibility: 'PRIVATE' }));
    await releases(c, p, rel({ version: '1.1.0', visibility: 'PROJECT_PAGE', title: 'Page only', releasedAt: '2026-11-05T10:00:00Z' }));
    await releases(c, p, rel({ version: '1.2.0', visibility: 'PUBLIC_CHANGELOG', title: 'Promoted', releasedAt: '2026-11-09T10:00:00Z' }));
    const body = (await (await t.app.request('/api/v1/projects/atlas')).json()).data;
    expect(body.releases.map((r) => r.version)).toEqual(['1.2.0', '1.1.0']);
    expect(JSON.stringify(body)).not.toContain('PRIVATE');
    expect(body.releases[0]).not.toHaveProperty('visibility');
  });

  it('refreshes the cached project page and changelog as soon as a release changes', async () => {
    const c = await admin(); let p = await mk(c); p = await setStatus(c, p, 'PUBLISHED');
    expect((await (await t.app.request('/api/v1/projects/atlas')).json()).data.releases).toHaveLength(0);
    expect((await (await t.app.request('/api/v1/changelog')).json()).data.items).toHaveLength(0);
    const r = (await (await releases(c, p, rel())).json()).data;
    expect((await (await t.app.request('/api/v1/projects/atlas')).json()).data.releases).toHaveLength(1);
    expect((await (await t.app.request('/api/v1/changelog')).json()).data.items).toHaveLength(1);
    await c.patch(`/api/admin/projects/${p.id}/releases/${r.id}`, { visibility: 'PRIVATE', expectedRevision: 1 });
    expect((await (await t.app.request('/api/v1/projects/atlas')).json()).data.releases).toHaveLength(0);
    expect((await (await t.app.request('/api/v1/changelog')).json()).data.items).toHaveLength(0);
  });
});

describe('public changelog (§7.1)', () => {
  it('lists only promoted releases of published standard projects, newest first, with keyset pagination', async () => {
    const c = await admin();
    let a = await mk(c); a = await setStatus(c, a, 'PUBLISHED');
    let u = await mk(c, { name: 'Unlisted', slug: 'unlisted' }); u = await setStatus(c, u, 'UNLISTED');
    let rs = await mk(c, { name: 'Forge', slug: 'forge' }); rs = await setStatus(c, rs, 'RESTRICTED');
    const d = await mk(c, { name: 'Draft', slug: 'draft' });
    for (let i = 1; i <= 5; i++) await releases(c, a, rel({ version: `1.${i}.0`, title: `R${i}`, releasedAt: `2026-11-0${i}T10:00:00Z` }));
    for (const p of [u, d]) await releases(c, p, rel());
    await releases(c, rs, rel({ releasedAt: '2026-10-15T10:00:00Z' }));
    const page1 = (await (await t.app.request('/api/v1/changelog?limit=2')).json()).data;
    expect(page1.items.map((i) => i.title)).toEqual(['R5', 'R4']); expect(page1.nextCursor).toBeTruthy();
    expect(page1.items[0].project).toEqual({ slug: 'atlas', name: 'Atlas' });
    const page2 = (await (await t.app.request(`/api/v1/changelog?limit=2&cursor=${page1.nextCursor}`)).json()).data;
    const page3 = (await (await t.app.request(`/api/v1/changelog?limit=2&cursor=${page2.nextCursor}`)).json()).data;
    expect([...page2.items, ...page3.items].filter((i) => !i.restricted).map((i) => i.title)).toEqual(['R3', 'R2', 'R1']);
    expect(page3.items.filter((i) => i.restricted)).toHaveLength(1); expect(page3.nextCursor).toBeNull();
    const all = JSON.stringify((await (await t.app.request('/api/v1/changelog?limit=50')).json()).data);
    for (const hidden of ['forge', 'Forge', 'unlisted', 'draft']) expect(all).not.toContain(hidden);
  });

  it('lists restricted entries in both feeds as marked stubs that leak nothing and stay distinct', async () => {
    const c = client(t.app); await c.login();
    let p = await mk(c, { name: 'Forge', slug: 'forge' }); p = await setStatus(c, p, 'RESTRICTED');
    const ids = [];
    for (const version of ['7.7.1', '7.7.2']) ids.push((await (await c.post(`/api/admin/projects/${p.id}/releases`, rel({ version, title: 'Hidden title', featuresAdded: ['Hidden feature'] }))).json()).data.id);
    const rss = await (await t.app.request('/changelog/rss.xml')).text();
    const feed = await (await t.app.request('/changelog/feed.json')).json();
    const guids = [...rss.matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map((m) => m[1]);
    expect(new Set(guids).size).toBe(2);
    expect(feed.items.map((i) => i.id).sort()).toEqual([...guids].sort());
    expect(feed.items.every((i) => i.title.startsWith('[Restricted]') && i.url.endsWith('/restricted'))).toBe(true);
    expect(rss.match(/<link>[^<]*\/restricted<\/link>/g)).toHaveLength(2);
    for (const secret of ['forge', 'Forge', 'Hidden', '7.7.', p.id, ...ids]) expect(rss + JSON.stringify(feed)).not.toContain(secret);
  });

  it('drops entries when the project is unpublished, moved to restricted or deleted', async () => {
    const c = await admin(); let p = await mk(c); p = await setStatus(c, p, 'PUBLISHED');
    await releases(c, p, rel());
    const count = async () => (await (await t.app.request('/api/v1/changelog')).json()).data.items.length;
    expect(await count()).toBe(1);
    p = await setStatus(c, p, 'RESTRICTED'); expect(await count()).toBe(1);
    const stub = (await (await t.app.request('/api/v1/changelog')).json()).data.items[0];
    expect(stub).toEqual({ restricted: true, key: expect.stringMatching(/^[0-9a-f]{16}$/), releasedAt: expect.any(String), label: 'A restricted project released an update', gateUrl: '/restricted' });
    p = await setStatus(c, p, 'PUBLISHED'); expect(await count()).toBe(1);
    await c.del(`/api/admin/projects/${p.id}`); expect(await count()).toBe(0);
  });

  it('rejects malformed cursors and out-of-range limits', async () => {
    expect((await t.app.request('/api/v1/changelog?cursor=!!!')).status).toBe(400);
    expect((await t.app.request('/api/v1/changelog?limit=500')).status).toBe(422);
    expect((await t.app.request('/api/v1/changelog?extra=1')).status).toBe(422);
  });
});

describe('project sections (§2.3)', () => {
  it('creates sections in order, edits with locking, reorders, hides and deletes', async () => {
    const c = await admin(); let p = await mk(c); p = await setStatus(c, p, 'PUBLISHED');
    const ids = [];
    for (const h of ['Problem', 'Approach', 'Results']) ids.push((await (await sections(c, p, { heading: h, body: `${h} text`, kind: 'OTHER' })).json()).data.id);
    const pub = async () => (await (await t.app.request('/api/v1/projects/atlas')).json()).data.sections.map((s) => s.heading);
    expect(await pub()).toEqual(['Problem', 'Approach', 'Results']);
    const re = await c.call('PUT', `/api/admin/projects/${p.id}/sections/order`, { body: { orderedIds: [ids[2], ids[0], ids[1]] } });
    expect(re.status).toBe(200); expect(await pub()).toEqual(['Results', 'Problem', 'Approach']);
    const hide = await c.patch(`/api/admin/projects/${p.id}/sections/${ids[0]}`, { isVisible: false, expectedRevision: 1 }); expect(hide.status).toBe(200);
    expect(await pub()).toEqual(['Results', 'Approach']);
    expect((await (await c.get(`/api/admin/projects/${p.id}/sections`)).json()).data).toHaveLength(3);
    const stale = await c.patch(`/api/admin/projects/${p.id}/sections/${ids[0]}`, { heading: 'X', expectedRevision: 1 }); expect(stale.status).toBe(409);
    expect((await c.del(`/api/admin/projects/${p.id}/sections/${ids[1]}`)).status).toBe(204);
    expect(await pub()).toEqual(['Results']);
    expect((await c.del(`/api/admin/projects/${p.id}/sections/${ids[1]}`)).status).toBe(404);
  });

  it('refuses a reorder that omits, repeats or invents a section, and never touches another project', async () => {
    const c = await admin(); const a = await mk(c); const b = await mk(c, { name: 'Beta', slug: 'beta' });
    const a1 = (await (await sections(c, a, { heading: 'A1' })).json()).data.id; const a2 = (await (await sections(c, a, { heading: 'A2' })).json()).data.id;
    const b1 = (await (await sections(c, b, { heading: 'B1' })).json()).data.id;
    const put = (p, ids) => c.call('PUT', `/api/admin/projects/${p.id}/sections/order`, { body: { orderedIds: ids } });
    for (const bad of [[a1], [a1, a1], [a1, a2, a2], [a1, b1], [a1, a2, '3f0c2b5e-0000-4000-8000-000000000000']]) expect((await put(a, bad)).status).toBe(422);
    expect((await c.patch(`/api/admin/projects/${a.id}/sections/${b1}`, { heading: 'hijack', expectedRevision: 1 })).status).toBe(404);
    expect((await c.del(`/api/admin/projects/${a.id}/sections/${b1}`)).status).toBe(404);
  });

  it('stores section text as plain text and never as markup that the API echoes unescaped as HTML', async () => {
    const c = await admin(); let p = await mk(c); p = await setStatus(c, p, 'PUBLISHED');
    await sections(c, p, { heading: 'Notes', body: '<script>alert(1)</script>' });
    const r = await t.app.request('/api/v1/projects/atlas');
    expect(r.headers.get('content-type')).toMatch(/application\/json/);
    expect((await r.json()).data.sections[0].body).toBe('<script>alert(1)</script>');
  });

  it('validates kinds, lengths and unknown fields', async () => {
    const c = await admin(); const p = await mk(c);
    for (const bad of [{ heading: '' }, { heading: 'x', kind: 'NOPE' }, { heading: 'x'.repeat(121) }, { heading: 'x', body: 'y'.repeat(20001) }, { heading: 'x', extra: 1 }]) expect((await sections(c, p, bad)).status).toBe(422);
  });

  it('shows sections and releases of restricted projects only behind the gate', async () => {
    const c = await admin(); let p = await mk(c, { name: 'Forge', slug: 'forge' });
    p = await setStatus(c, p, 'RESTRICTED');
    await sections(c, p, { heading: 'Secret plans', body: 'hidden' }); await releases(c, p, rel({ title: 'Hidden release' }));
    for (const u of ['/api/v1/projects/forge', '/api/v1/projects', '/api/v1/changelog', '/api/v1/restricted/projects/forge']) {
      const txt = await (await t.app.request(u)).text(); expect(txt, u).not.toContain('Secret plans'); expect(txt, u).not.toContain('Hidden release');
    }
    const grant = await t.app.request('/api/v1/restricted/access', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ responsibility: true, risksRead: true, ageDeclaration: true }) });
    expect(grant.status).toBeLessThan(300);
    const cookie = grant.headers.get('set-cookie').split(';')[0];
    const inside = (await (await t.app.request('/api/v1/restricted/projects/forge', { headers: { cookie } })).json()).data;
    expect(inside.sections[0].heading).toBe('Secret plans'); expect(inside.releases[0].title).toBe('Hidden release');
  });
});
