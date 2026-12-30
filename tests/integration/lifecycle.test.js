import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, png } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const json = async (r) => (await r.json());
const mk = async (c, o = {}) => (await json(await c.post('/api/admin/projects', projectBody(o)))).data;
const patch = async (c, p, body) => json(await c.patch(`/api/admin/projects/${p.id}`, { ...body, expectedVersion: p.version }));
const upload = async (c) => (await json(await c.post('/api/admin/media?alt=x', await png(), { raw: true, headers: { 'content-type': 'image/png' } }))).data;
const section = (c, p, body) => c.post(`/api/admin/projects/${p.id}/sections`, body);

describe('revisions and rollback (§15.2)', () => {
  it('records a revision on create and every update, newest first', async () => {
    const c = await admin(); let p = await mk(c);
    p = (await patch(c, p, { summary: 'Second summary' })).data;
    p = (await patch(c, p, { summary: 'Third summary' })).data;
    const revs = (await json(await c.get(`/api/admin/projects/${p.id}/revisions`))).data;
    expect(revs.map((r) => r.revision)).toEqual([3, 2, 1]);
    expect(revs[0].snapshot.summary).toBe('Third summary');
  });

  it('rolls content back without touching slug or publication status, and records the rollback as a new revision', async () => {
    const c = await admin(); let p = await mk(c);
    p = (await patch(c, p, { summary: 'Edited summary', publicationStatus: 'PUBLISHED' })).data;
    const revs = (await json(await c.get(`/api/admin/projects/${p.id}/revisions`))).data;
    const first = revs.find((r) => r.revision === 1);
    const res = await c.post(`/api/admin/projects/${p.id}/revisions/${first.id}/rollback`, { expectedVersion: p.version });
    expect(res.status).toBe(200);
    const after = (await json(res)).data;
    expect(after.summary).toBe('A working summary.');
    expect(after.publicationStatus).toBe('PUBLISHED');
    expect(after.slug).toBe('atlas');
    expect(after.version).toBe(p.version + 1);
    const latest = (await json(await c.get(`/api/admin/projects/${p.id}/revisions`))).data[0];
    expect(latest.reason).toMatch(/rolled back to revision 1/);
  });

  it('refuses a rollback made against a stale version and an unknown revision', async () => {
    const c = await admin(); let p = await mk(c);
    p = (await patch(c, p, { summary: 'v2 summary' })).data;
    const rev = (await json(await c.get(`/api/admin/projects/${p.id}/revisions`))).data[1];
    expect((await c.post(`/api/admin/projects/${p.id}/revisions/${rev.id}/rollback`, { expectedVersion: 1 })).status).toBe(409);
    expect((await c.post(`/api/admin/projects/${p.id}/revisions/00000000-0000-4000-8000-000000000000/rollback`, { expectedVersion: p.version })).status).toBe(404);
  });

  it('requires an admin session', async () => {
    const c = await admin(); const p = await mk(c);
    const anon = client(t.app);
    expect((await anon.get(`/api/admin/projects/${p.id}/revisions`)).status).toBe(401);
    expect((await anon.post(`/api/admin/projects/${p.id}/duplicate`, {})).status).toBe(401);
  });

  it('keeps at most 50 revisions per project', async () => {
    const c = await admin(); let p = await mk(c);
    for (let i = 0; i < 55; i++) p = (await patch(c, p, { summary: `Summary ${i}` })).data;
    const revs = (await json(await c.get(`/api/admin/projects/${p.id}/revisions`))).data;
    expect(revs).toHaveLength(50);
    expect(revs[0].revision).toBe(p.version);
  });
});

describe('duplicate, archive, restore (§9.2)', () => {
  it('duplicates as a draft with a free slug and copies sections but never releases or visibility', async () => {
    const c = await admin(); let p = await mk(c);
    await section(c, p, { heading: 'Why', body: 'Because.' });
    await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.0.0', releasedAt: '2026-11-01T10:00:00Z', title: 'R', visibility: 'PUBLIC_CHANGELOG' });
    p = (await patch(c, p, { publicationStatus: 'PUBLISHED' })).data;
    const d1 = (await json(await c.post(`/api/admin/projects/${p.id}/duplicate`, {}))).data;
    const d2 = (await json(await c.post(`/api/admin/projects/${p.id}/duplicate`, {}))).data;
    expect([d1.slug, d2.slug]).toEqual(['atlas-copy', 'atlas-copy-2']);
    expect(d1.publicationStatus).toBe('DRAFT'); expect(d1.name).toBe('Atlas (copy)');
    const secs = (await json(await c.get(`/api/admin/projects/${d1.id}/sections`))).data;
    expect(secs.map((s) => s.heading)).toEqual(['Why']);
    expect((await json(await c.get(`/api/admin/projects/${d1.id}/releases`))).data).toHaveLength(0);
    expect((await t.app.request('/api/v1/projects/atlas-copy')).status).toBe(404);
  });

  it('archives (public page becomes 410) and restores the previous lifecycle', async () => {
    const c = await admin(); let p = await mk(c);
    p = (await patch(c, p, { lifecycleStatus: 'LIVE', publicationStatus: 'PUBLISHED' })).data;
    const a = await c.post(`/api/admin/projects/${p.id}/archive`, { expectedVersion: p.version });
    expect(a.status).toBe(200);
    const archived = (await json(a)).data; expect(archived.lifecycleStatus).toBe('ARCHIVED');
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(410);
    const un = await c.post(`/api/admin/projects/${p.id}/unarchive`, { expectedVersion: archived.version });
    const restored = (await json(un)).data;
    expect(restored.lifecycleStatus).toBe('LIVE');
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(200);
    expect((await c.post(`/api/admin/projects/${p.id}/unarchive`, { expectedVersion: restored.version })).status).toBe(409);
  });

  it('keeps a deleted project\'s slug reserved, and restores it as a draft', async () => {
    const c = await admin(); const p = await mk(c);
    await c.del(`/api/admin/projects/${p.id}`);
    expect((await json(await c.get('/api/admin/projects-deleted'))).data.map((x) => x.slug)).toEqual(['atlas']);
    const clash = await c.post('/api/admin/projects', projectBody());
    expect(clash.status).toBe(409); expect((await json(clash)).error.code).toBe('SLUG_TAKEN');
    const ok = await c.post(`/api/admin/projects/${p.id}/restore-deleted`, {});
    expect(ok.status).toBe(200); expect((await json(ok)).data.publicationStatus).toBe('DRAFT');
    expect((await json(await c.get('/api/admin/projects-deleted'))).data).toHaveLength(0);
    expect((await c.post(`/api/admin/projects/${p.id}/restore-deleted`, {})).status).toBe(404);
  });
});

describe('experiment graduation (HXC §1.1)', () => {
  it('keeps id, slug and history while leaving the Lab and changing lifecycle', async () => {
    const c = await admin(); let p = await mk(c, { isExperimental: true, layout: 'LAB_EXPERIMENT', lifecycleStatus: 'PROTOTYPE' });
    p = (await patch(c, p, { publicationStatus: 'PUBLISHED' })).data;
    const g = await c.post(`/api/admin/projects/${p.id}/graduate`, { lifecycleStatus: 'LIVE', layout: 'CASE_STUDY', expectedVersion: p.version });
    expect(g.status).toBe(200);
    const after = (await json(g)).data;
    expect(after).toMatchObject({ id: p.id, slug: 'atlas', isExperimental: false, lifecycleStatus: 'LIVE', layout: 'CASE_STUDY' });
    expect((await c.post(`/api/admin/projects/${p.id}/graduate`, { lifecycleStatus: 'LIVE', expectedVersion: after.version })).status).toBe(409);
  });
  it('rejects graduating into CONCEPT or ARCHIVED', async () => {
    const c = await admin(); const p = await mk(c, { isExperimental: true });
    for (const lifecycleStatus of ['CONCEPT', 'ARCHIVED']) expect((await c.post(`/api/admin/projects/${p.id}/graduate`, { lifecycleStatus, expectedVersion: p.version })).status).toBe(422);
  });
});

describe('curated related projects (§4.2)', () => {
  it('puts curated picks first, never shows unpublished or restricted ones, and refuses self or unknown ids', async () => {
    const c = await admin();
    const a = await mk(c, { name: 'A', slug: 'aa', tags: ['x'] });
    const pub = async (o) => { let p = await mk(c, o); return (await patch(c, p, { publicationStatus: 'PUBLISHED' })).data; };
    const b = await pub({ name: 'B', slug: 'bb' }); const hidden = await mk(c, { name: 'H', slug: 'hh' });
    const r = await pub({ name: 'R', slug: 'rr' }); await patch(c, r, { publicationStatus: 'RESTRICTED' });
    const scored = await pub({ name: 'S', slug: 'ss', tags: ['x'] });
    await patch(c, a, { publicationStatus: 'PUBLISHED' });
    expect((await c.call('PUT', `/api/admin/projects/${a.id}/related`, { body: { relatedIds: [a.id] } })).status).toBe(422);
    expect((await c.call('PUT', `/api/admin/projects/${a.id}/related`, { body: { relatedIds: ['00000000-0000-4000-8000-000000000000'] } })).status).toBe(422);
    const ok = await c.call('PUT', `/api/admin/projects/${a.id}/related`, { body: { relatedIds: [b.id, hidden.id, r.id] } });
    expect(ok.status).toBe(200);
    const page = (await json(await t.app.request('/api/v1/projects/aa'))).data;
    expect(page.related.map((x) => x.slug)).toEqual(['bb', 'ss']);
    expect(scored.slug).toBe('ss');
  });
});

describe('case-study block engine (§14)', () => {
  it('stores validated blocks, rejects malformed ones, and keeps older rich text working', async () => {
    const c = await admin(); const p = await mk(c); const m = await upload(c);
    const ok = await section(c, p, { heading: 'Shot', blockType: 'image', data: { mediaId: m.id, alt: 'Dashboard', caption: 'The dashboard' } });
    expect(ok.status).toBe(201); expect((await json(ok)).data.blockType).toBe('image');
    const metrics = await section(c, p, { heading: 'Results', blockType: 'metrics', data: { items: [{ label: 'Load time', value: '1.2 s', source: 'Lighthouse run, 2026-12-01' }] } });
    expect(metrics.status).toBe(201);
    const bad = [
      { blockType: 'image', data: { mediaId: 'not-a-uuid', alt: 'x' } },
      { blockType: 'image', data: { mediaId: '00000000-0000-4000-8000-000000000000', alt: 'x' } },
      { blockType: 'metrics', data: { items: [{ label: 'Users', value: '1M' }] } },
      { blockType: 'code', data: { code: '' } },
      { blockType: 'video', data: { url: 'javascript:alert(1)' } },
      { blockType: 'link_list', data: { items: [{ label: 'x', url: 'ftp://x.test' }] } },
      { blockType: 'architecture_diagram', data: { nodes: [{ id: 'a', label: 'A' }], edges: [{ from: 'a', to: 'zzz' }] } },
      { blockType: 'nonsense', data: {} },
    ];
    for (const b of bad) expect((await section(c, p, { heading: 'Bad', ...b })).status, JSON.stringify(b)).toBe(422);
    const rich = await section(c, p, { heading: 'Story', body: 'Plain text.' });
    expect((await json(rich)).data).toMatchObject({ blockType: 'rich_text', body: 'Plain text.' });
  });

  it('refuses private media inside blocks and switches block type without losing validation', async () => {
    const c = await admin(); const p = await mk(c); const m = await upload(c);
    await t.pool.query('update media set is_private = true where id = $1', [m.id]);
    expect((await section(c, p, { heading: 'Shot', blockType: 'image', data: { mediaId: m.id, alt: 'x' } })).status).toBe(422);
    const s = (await json(await section(c, p, { heading: 'Q', blockType: 'quote', data: { text: 'Hello', attribution: 'Me' } }))).data;
    const bad = await c.patch(`/api/admin/projects/${p.id}/sections/${s.id}`, { blockType: 'callout', expectedRevision: s.revision });
    expect(bad.status).toBe(422);
    const good = await c.patch(`/api/admin/projects/${p.id}/sections/${s.id}`, { blockType: 'callout', data: { tone: 'warning', text: 'Careful' }, expectedRevision: s.revision });
    expect(good.status).toBe(200); expect((await json(good)).data.data.tone).toBe('warning');
  });

  it('recovers older content whose stored data no longer matches its schema instead of breaking the page', async () => {
    const c = await admin(); const p = await mk(c);
    const s = (await json(await section(c, p, { heading: 'Q', blockType: 'quote', data: { text: 'Hello' } }))).data;
    await t.pool.query(`update project_sections set data = '{"legacy":true}'::jsonb, schema_version = 0 where id = $1`, [s.id]);
    const list = (await json(await c.get(`/api/admin/projects/${p.id}/sections`))).data;
    expect(list[0]).toMatchObject({ blockType: 'rich_text', needsRecovery: true });
  });

  it('shows block sections on the public project API in order', async () => {
    const c = await admin(); const p = await mk(c);
    await section(c, p, { heading: 'One', blockType: 'statement', data: { text: 'A bold claim' } });
    await section(c, p, { heading: 'Two', blockType: 'code', data: { language: 'js', code: 'console.log(1)' } });
    await patch(c, p, { publicationStatus: 'PUBLISHED' });
    const page = (await json(await t.app.request('/api/v1/projects/atlas'))).data;
    expect(page.sections.map((s) => s.blockType)).toEqual(['statement', 'code']);
  });
});

describe('discovery filters and facets (§13)', () => {
  it('filters by featured, year and combined facets and reports counts without hidden projects', async () => {
    const c = await admin();
    const pub = async (o, patchBody = {}) => { const p = await mk(c, o); return (await patch(c, p, { publicationStatus: 'PUBLISHED', ...patchBody })).data; };
    await pub({ name: 'A', slug: 'aa', category: 'tools', technologies: ['Astro'], isFeatured: true });
    await pub({ name: 'B', slug: 'bb', category: 'tools', technologies: ['Astro', 'Hono'] });
    await pub({ name: 'C', slug: 'cc', category: 'games', technologies: ['Three.js'], isExperimental: true });
    const hidden = await mk(c, { name: 'D', slug: 'dd', category: 'secret', technologies: ['Hidden'] });
    await patch(c, hidden, { publicationStatus: 'RESTRICTED' });
    const list = async (qs) => (await json(await t.app.request(`/api/v1/projects?${qs}`))).data;
    expect((await list('featured=true')).items.map((p) => p.slug)).toEqual(['aa']);
    expect((await list(`year=${new Date().getUTCFullYear()}&category=tools`)).total).toBe(2);
    expect((await t.app.request('/api/v1/projects?year=1999')).status).toBe(422);
    expect((await t.app.request('/api/v1/projects?featured=false')).status).toBe(422);
    const f = (await json(await t.app.request('/api/v1/projects-facets'))).data;
    expect(f.categories).toEqual([{ value: 'tools', count: 2 }, { value: 'games', count: 1 }]);
    expect(f.technologies[0]).toEqual({ value: 'Astro', count: 2 });
    expect(f).toMatchObject({ total: 3, experiments: 1, featured: 1 });
    expect(JSON.stringify(f)).not.toMatch(/secret|Hidden/);
  });
});
