import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { boot, client, OWNER, projectBody } from '../helpers.js';
import { slugifyName } from '../../shared/validation/taxonomy.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const mk = async (c, o = {}) => (await (await c.post('/api/admin/projects', projectBody(o))).json()).data;
const patch = async (c, p, body) => (await (await c.patch(`/api/admin/projects/${p.id}`, { ...body, expectedVersion: p.version })).json()).data;
const all = async (c) => (await (await c.get('/api/admin/taxonomy')).json()).data;
const names = (list) => list.map((x) => x.name);
const rowsOf = async (q) => (await t.db.execute(q)).rows;

describe('taxonomy sync (§4.3)', () => {
  it('creates dictionary entries and join rows when a project is saved, and reuses them', async () => {
    const c = await admin();
    const a = await mk(c, { slug: 'proj-a', name: 'A', category: 'Tools', tags: ['fast', 'small'], technologies: ['Node.js', 'PostgreSQL'] });
    await mk(c, { slug: 'proj-b', name: 'B', category: 'Tools', tags: ['fast'], technologies: ['Node.js'] });
    const d = await all(c);
    expect(names(d.categories)).toEqual(['Tools']);
    expect(names(d.tags)).toEqual(['fast', 'small']);
    expect(names(d.technologies)).toEqual(['Node.js', 'PostgreSQL']);
    expect(d.tags.find((x) => x.name === 'fast').usage).toBe(2);
    expect(d.technologies.find((x) => x.name === 'PostgreSQL').usage).toBe(1);
    expect(await rowsOf(sql`select 1 from project_tags where project_id = ${a.id}`)).toHaveLength(2);
    expect(await rowsOf(sql`select 1 from project_technologies where project_id = ${a.id}`)).toHaveLength(2);
  });

  it('stores the canonical spelling and drops duplicates, whatever the capitalisation typed', async () => {
    const c = await admin();
    await mk(c, { slug: 'proj-a', name: 'A', technologies: ['React'], tags: ['UI'], category: 'Web' });
    const b = await mk(c, { slug: 'proj-b', name: 'B', technologies: ['react', 'REACT', ' React '], tags: ['ui'], category: 'web' });
    expect(b.technologies).toEqual(['React']); expect(b.tags).toEqual(['UI']); expect(b.category).toBe('Web');
    expect(names((await all(c)).technologies)).toEqual(['React']);
  });

  it('tells C++ and C# apart and keeps symbols-only names', async () => {
    const c = await admin();
    const p = await mk(c, { slug: 'proj-a', name: 'A', technologies: ['C++', 'C#', '.NET', 'Go'] });
    expect(p.technologies).toEqual(['C++', 'C#', '.NET', 'Go']);
    expect(names((await all(c)).technologies)).toHaveLength(4);
    const probes = ['C++', 'C#', '.NET', 'Node.js', '  Vue 3 ', 'ß', '日本語', '+++', 'a/b'];
    for (const word of probes) {
      const [row] = await rowsOf(sql`select hx_slugify(${word}) as s`);
      const js = slugifyName(word);
      expect(row.s).toBe(js === '' ? row.s : js);
      expect(row.s.length).toBeGreaterThan(0);
    }
  });

  it('updates join rows when a project changes, and keeps them out of the way of other writes', async () => {
    const c = await admin();
    let p = await mk(c, { slug: 'proj-a', name: 'A', tags: ['x', 'y'] });
    p = await patch(c, p, { tags: ['y', 'z'] });
    const rows = await rowsOf(sql`select t.name from project_tags j join tags t on t.id = j.tag_id where j.project_id = ${p.id} order by t.name`);
    expect(rows.map((r) => r.name)).toEqual(['y', 'z']);
    p = await patch(c, p, { summary: 'Only the summary changed.' });
    expect(p.tags).toEqual(['y', 'z']);
    expect(await rowsOf(sql`select 1 from project_tags where project_id = ${p.id}`)).toHaveLength(2);
  });

  it('backfills existing projects when the sync runs over legacy rows', async () => {
    const c = await admin(); const p = await mk(c, { slug: 'proj-a', name: 'A', technologies: ['Rust'] });
    await t.db.execute(sql`delete from project_technologies; delete from technologies`);
    await t.db.execute(sql`update projects set category = category, tags = tags, technologies = technologies`);
    expect(names((await all(c)).technologies)).toEqual(['Rust']);
    expect(await rowsOf(sql`select 1 from project_technologies where project_id = ${p.id}`)).toHaveLength(1);
  });
});

describe('taxonomy management', () => {
  it('requires an admin session and rejects unknown kinds and bad bodies', async () => {
    expect((await t.app.request('/api/admin/taxonomy')).status).toBe(401);
    const c = await admin();
    expect((await c.get('/api/admin/taxonomy/colours')).status).toBe(404);
    expect((await c.post('/api/admin/taxonomy/tags', { name: '' })).status).toBe(422);
    expect((await c.post('/api/admin/taxonomy/tags', { name: 'ok', extra: 1 })).status).toBe(422);
    expect((await c.patch('/api/admin/taxonomy/tags/not-a-uuid', { name: 'x', expectedRevision: 1 })).status).toBe(404);
  });

  it('creates entries with descriptions and refuses a name whose slug is taken', async () => {
    const c = await admin();
    const r = await c.post('/api/admin/taxonomy/technologies', { name: 'Astro', description: 'Static-first web framework' });
    expect(r.status).toBe(201); expect((await r.json()).data).toMatchObject({ name: 'Astro', slug: 'astro', usage: 0 });
    const dup = await c.post('/api/admin/taxonomy/technologies', { name: 'ASTRO' });
    expect(dup.status).toBe(409); expect((await dup.json()).error.code).toBe('NAME_TAKEN');
  });

  it('renames everywhere: dictionary, project values, join rows and the public project', async () => {
    const c = await admin();
    let p = await mk(c, { slug: 'proj-a', name: 'A', tags: ['alpha', 'beta'], technologies: ['Postgres'], category: 'Data' });
    p = await patch(c, p, { publicationStatus: 'PUBLISHED' });
    const d = await all(c); const tech = d.technologies[0]; const cat = d.categories[0]; const tag = d.tags.find((x) => x.name === 'alpha');
    expect((await c.patch(`/api/admin/taxonomy/technologies/${tech.id}`, { name: 'PostgreSQL', expectedRevision: tech.revision })).status).toBe(200);
    expect((await c.patch(`/api/admin/taxonomy/categories/${cat.id}`, { name: 'Databases', expectedRevision: cat.revision })).status).toBe(200);
    expect((await c.patch(`/api/admin/taxonomy/tags/${tag.id}`, { name: 'omega', expectedRevision: tag.revision })).status).toBe(200);
    const pub = (await (await t.app.request('/api/v1/projects/proj-a')).json()).data.project;
    expect(pub.technologies).toEqual(['PostgreSQL']); expect(pub.category).toBe('Databases'); expect(pub.tags).toEqual(['omega', 'beta']);
    const rows = await rowsOf(sql`select t.name from project_technologies j join technologies t on t.id = j.technology_id where j.project_id = ${p.id}`);
    expect(rows.map((r) => r.name)).toEqual(['PostgreSQL']);
    expect(await rowsOf(sql`select 1 from technologies`)).toHaveLength(1);
  });

  it('allows a case-only rename and refuses a rename onto an existing entry', async () => {
    const c = await admin();
    await mk(c, { slug: 'proj-a', name: 'A', tags: ['vue', 'react'] });
    const d = await all(c); const vue = d.tags.find((x) => x.name === 'vue'); const react = d.tags.find((x) => x.name === 'react');
    expect((await c.patch(`/api/admin/taxonomy/tags/${vue.id}`, { name: 'Vue', expectedRevision: vue.revision })).status).toBe(200);
    const clash = await c.patch(`/api/admin/taxonomy/tags/${react.id}`, { name: 'VUE', expectedRevision: react.revision });
    expect(clash.status).toBe(409); expect((await clash.json()).error.code).toBe('NAME_TAKEN');
  });

  it('refuses a stale edit', async () => {
    const c = await admin();
    const r = (await (await c.post('/api/admin/taxonomy/tags', { name: 'one' })).json()).data;
    expect((await c.patch(`/api/admin/taxonomy/tags/${r.id}`, { description: 'x', expectedRevision: r.revision })).status).toBe(200);
    const stale = await c.patch(`/api/admin/taxonomy/tags/${r.id}`, { description: 'y', expectedRevision: r.revision });
    expect(stale.status).toBe(409); expect((await stale.json()).error.code).toBe('REVISION_CONFLICT');
  });

  it('merges one entry into another, without duplicates, and removes the source', async () => {
    const c = await admin();
    const p1 = await mk(c, { slug: 'proj-a', name: 'A', technologies: ['JS', 'JavaScript', 'CSS'] });
    await mk(c, { slug: 'proj-b', name: 'B', technologies: ['JS'] });
    const d = await all(c); const js = d.technologies.find((x) => x.name === 'JS'); const full = d.technologies.find((x) => x.name === 'JavaScript');
    expect((await c.post(`/api/admin/taxonomy/technologies/${js.id}/merge`, { intoId: full.id })).status).toBe(200);
    const after = await all(c);
    expect(names(after.technologies)).toEqual(['CSS', 'JavaScript']);
    expect(after.technologies.find((x) => x.name === 'JavaScript').usage).toBe(2);
    const a = (await (await c.get(`/api/admin/projects/${p1.id}`)).json()).data;
    expect(a.technologies).toEqual(['JavaScript', 'CSS']);
    expect((await c.post(`/api/admin/taxonomy/technologies/${full.id}/merge`, { intoId: full.id })).status).toBe(422);
  });

  it('refuses to delete an entry in use, and with force removes it from projects', async () => {
    const c = await admin();
    const p = await mk(c, { slug: 'proj-a', name: 'A', tags: ['keep', 'drop'], category: 'Solo' });
    const d = await all(c); const drop = d.tags.find((x) => x.name === 'drop'); const cat = d.categories[0];
    const refused = await c.del(`/api/admin/taxonomy/tags/${drop.id}`);
    expect(refused.status).toBe(409); expect((await refused.json()).error).toMatchObject({ code: 'IN_USE' });
    expect((await c.del(`/api/admin/taxonomy/tags/${drop.id}?force=true`)).status).toBe(204);
    expect((await c.del(`/api/admin/taxonomy/categories/${cat.id}?force=true`)).status).toBe(204);
    const a = (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data;
    expect(a.tags).toEqual(['keep']); expect(a.category).toBe('');
    expect(names((await all(c)).tags)).toEqual(['keep']);
    expect((await c.del(`/api/admin/taxonomy/tags/${drop.id}`)).status).toBe(404);
  });

  it('deletes an unused entry without force and does not recreate it', async () => {
    const c = await admin();
    const r = (await (await c.post('/api/admin/taxonomy/tags', { name: 'spare' })).json()).data;
    expect((await c.del(`/api/admin/taxonomy/tags/${r.id}`)).status).toBe(204);
    expect((await all(c)).tags).toHaveLength(0);
  });

  it('ignores deleted projects in usage counts', async () => {
    const c = await admin();
    const p = await mk(c, { slug: 'proj-a', name: 'A', tags: ['solo'] });
    await c.del(`/api/admin/projects/${p.id}`);
    expect((await all(c)).tags[0].usage).toBe(0);
  });

  it('writes audit entries for management actions', async () => {
    const c = await admin();
    await c.post('/api/admin/taxonomy/tags', { name: 'audited' });
    const rows = await rowsOf(sql`select action from audit_logs where action like 'taxonomy.%'`);
    expect(rows.map((r) => r.action)).toContain('taxonomy.tags.created');
  });
});

describe('public taxonomy', () => {
  it('lists only what visible published projects use, and nothing from drafts, unlisted, restricted or deleted ones', async () => {
    const c = await admin();
    let pub = await mk(c, { slug: 'pub-p', name: 'Pub', category: 'Open', tags: ['seen'], technologies: ['Node.js'] });
    await patch(c, pub, { publicationStatus: 'PUBLISHED' });
    await mk(c, { slug: 'draft', name: 'Draft', category: 'Hidden', tags: ['draft-only'], technologies: ['Secret'] });
    let rest = await mk(c, { slug: 'rest-p', name: 'Rest', category: 'Gated', tags: ['gated-tag'], technologies: ['Gated'] });
    await patch(c, rest, { publicationStatus: 'RESTRICTED' });
    let unl = await mk(c, { slug: 'unl-p', name: 'Unl', tags: ['unlisted-tag'] });
    await patch(c, unl, { publicationStatus: 'UNLISTED' });
    const res = await t.app.request('/api/v1/taxonomy');
    expect(res.status).toBe(200);
    const body = await res.json(); const text = JSON.stringify(body);
    expect(body.data.categories).toEqual([{ name: 'Open', slug: 'open', description: '', count: 1 }]);
    expect(names(body.data.tags)).toEqual(['seen']); expect(names(body.data.technologies)).toEqual(['Node.js']);
    for (const leak of ['Hidden', 'draft-only', 'Secret', 'Gated', 'gated-tag', 'unlisted-tag']) expect(text).not.toContain(leak);
    expect(text).not.toContain('"id"');
  });

  it('refreshes after a project is unpublished', async () => {
    const c = await admin();
    let p = await mk(c, { slug: 'proj-a', name: 'A', tags: ['now'] });
    p = await patch(c, p, { publicationStatus: 'PUBLISHED' });
    expect(names((await (await t.app.request('/api/v1/taxonomy')).json()).data.tags)).toEqual(['now']);
    await patch(c, p, { publicationStatus: 'DRAFT' });
    expect((await (await t.app.request('/api/v1/taxonomy')).json()).data.tags).toEqual([]);
  });
});
