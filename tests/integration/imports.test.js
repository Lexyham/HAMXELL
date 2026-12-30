import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { boot, client, OWNER } from '../helpers.js';
import { buildZip } from '../zip.js';
import { safeFetch } from '../../server/src/core/ssrf.js';

let t; let htmlFor = {}; let ghFiles = {}; let ghMeta = null; const ghCalls = [];
const PUBLIC = [{ address: '93.184.216.34', family: 4 }];
const fakeRequest = async (u) => {
  const body = htmlFor[u.toString()];
  if (!body) return { status: 404, headers: {}, stream: Readable.from([Buffer.from('nope')]), destroy() {} };
  return { status: 200, headers: { 'content-type': body.type ?? 'text/html; charset=utf-8' }, stream: Readable.from([Buffer.from(body.html)]), destroy() {} };
};
const fetcher = (url) => safeFetch(url, { lookup: async () => PUBLIC, request: fakeRequest });
const githubFetch = async (url, opts) => {
  ghCalls.push({ url, auth: opts.headers.authorization });
  const path = new URL(url).pathname;
  const mk = (status, body) => ({ status, ok: status < 300, headers: new Headers(), json: async () => body });
  if (/^\/repos\/[^/]+\/[^/]+$/.test(path)) return ghMeta ? mk(200, ghMeta) : mk(404, {});
  const f = path.split('/contents/')[1];
  return ghFiles[f] !== undefined ? mk(200, { type: 'file', size: ghFiles[f].length, content: Buffer.from(ghFiles[f]).toString('base64') }) : mk(404, {});
};

beforeAll(async () => { t = await boot({}); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => {
  await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password);
  htmlFor = {}; ghFiles = {}; ghMeta = null; ghCalls.length = 0;
});

async function withImports() {
  const { createApp } = await import('../../server/src/app/createApp.js');
  const built = createApp({ config: t.config, db: t.db, pool: t.pool, cache: t.cache, storage: { put: async () => {}, get: async () => Buffer.alloc(0) }, logger: { error() {}, warn() {}, log() {} },
    integrations: { imports: { fetcher, githubFetch, githubToken: async () => 'ghp_test_token' } } });
  const c = client(built.app); await c.login(); return c;
}
const json = (r) => r.json();
const page = (o = {}) => ({ html: `<html><head><title>${o.title ?? 'Atlas Maps'}</title><meta name="description" content="${o.desc ?? 'A mapping tool.'}"><meta name="generator" content="Astro v4"></head></html>` });

describe('URL import', () => {
  it('creates a review job, then a draft project only after approval; lifecycle and publication are never imported', async () => {
    const c = await withImports(); htmlFor['https://example.com/atlas'] = page();
    const r = await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' });
    expect(r.status).toBe(201); const job = (await json(r)).data;
    expect(job.isNew).toBe(true); expect(job.proposed).toMatchObject({ name: 'Atlas Maps', summary: 'A mapping tool.', technologies: ['Astro'] });
    expect((await json(await c.get('/api/admin/projects'))).data).toHaveLength(0);
    const ok = await c.post(`/api/admin/imports/${job.id}/apply`, { fields: ['name', 'summary', 'technologies', 'externalUrl'] });
    expect(ok.status).toBe(200);
    const { project, created } = (await json(ok)).data;
    expect(created).toBe(true); expect(project).toMatchObject({ slug: 'atlas-maps', publicationStatus: 'DRAFT', lifecycleStatus: 'CONCEPT', technologies: ['Astro'] });
    expect((await c.post(`/api/admin/imports/${job.id}/apply`, { fields: ['name'] })).status).toBe(409);
  });

  it('re-importing the same site (different URL spelling) offers synchronisation, not a duplicate, and keeps identity', async () => {
    const c = await withImports(); htmlFor['https://example.com/atlas'] = page(); htmlFor['https://www.example.com/atlas/?utm_source=x'] = page({ title: 'Atlas Maps 2', desc: 'A better mapping tool.' });
    const first = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' }))).data;
    const created = (await json(await c.post(`/api/admin/imports/${first.id}/apply`, { fields: ['name', 'summary', 'technologies'] }))).data.project;
    await c.post(`/api/admin/projects/${created.id}/sections`, { heading: 'Keep me', body: 'x' });
    const again = (await json(await c.post('/api/admin/imports/url', { url: 'https://www.example.com/atlas/?utm_source=x' }))).data;
    expect(again.isNew).toBe(false); expect(again.matchedProject).toMatchObject({ id: created.id, slug: 'atlas-maps' });
    expect(again.diff.map((d) => d.field).sort()).toEqual(['externalUrl', 'name', 'summary']);
    expect(again.proposed.externalUrl).toBe('https://www.example.com/atlas/');
    const applied = await c.post(`/api/admin/imports/${again.id}/apply`, { fields: ['name', 'summary'] });
    expect(applied.status).toBe(200);
    const body = (await json(applied)).data;
    expect(body.promptRelease).toBe(true);
    expect(body.project).toMatchObject({ id: created.id, slug: 'atlas-maps', name: 'Atlas Maps 2', version: created.version + 1 });
    expect((await json(await c.get(`/api/admin/projects/${created.id}/sections`))).data).toHaveLength(1);
    expect((await json(await c.get('/api/admin/projects'))).data).toHaveLength(1);
    expect((await json(await c.get(`/api/admin/projects/${created.id}/sources`))).data[0]).toMatchObject({ kind: 'URL' });
  });

  it('never overwrites hand-edited fields unless each one is explicitly approved', async () => {
    const c = await withImports(); htmlFor['https://example.com/atlas'] = page(); htmlFor['https://example.com/atlas?x=1'] = page();
    const first = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' }))).data;
    let p = (await json(await c.post(`/api/admin/imports/${first.id}/apply`, { fields: ['name', 'summary'] }))).data.project;
    p = (await json(await c.patch(`/api/admin/projects/${p.id}`, { summary: 'My own words about this.', expectedVersion: p.version }))).data;
    htmlFor['https://example.com/atlas'] = page({ title: 'Atlas Maps', desc: 'Changed upstream.' });
    const again = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' }))).data;
    expect(again.diff.find((d) => d.field === 'summary')).toMatchObject({ manuallyEdited: true, recommended: false });
    const blocked = await c.post(`/api/admin/imports/${again.id}/apply`, { fields: ['summary'] });
    expect(blocked.status).toBe(409); expect((await json(blocked)).error.code).toBe('MANUAL_EDIT_PROTECTED');
    expect((await json(await c.get(`/api/admin/projects/${p.id}`))).data.summary).toBe('My own words about this.');
    const forced = await c.post(`/api/admin/imports/${again.id}/apply`, { fields: ['summary'], overrideManual: ['summary'] });
    expect(forced.status).toBe(200); expect((await json(forced)).data.project.summary).toBe('Changed upstream.');
  });

  it('refuses to apply a comparison made against an older project version', async () => {
    const c = await withImports(); htmlFor['https://example.com/atlas'] = page();
    const first = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' }))).data;
    const p = (await json(await c.post(`/api/admin/imports/${first.id}/apply`, { fields: ['name', 'summary'] }))).data.project;
    htmlFor['https://example.com/atlas'] = page({ title: 'Renamed Upstream' });
    const again = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' }))).data;
    await c.patch(`/api/admin/projects/${p.id}`, { category: 'maps', expectedVersion: p.version });
    const r = await c.post(`/api/admin/imports/${again.id}/apply`, { fields: ['name'] });
    expect(r.status).toBe(409); expect((await json(r)).error.code).toBe('STALE_COMPARISON');
  });

  it('can reject a job, and rejects applying fields that were not proposed', async () => {
    const c = await withImports(); htmlFor['https://example.com/atlas'] = page();
    const job = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/atlas' }))).data;
    expect((await c.post(`/api/admin/imports/${job.id}/apply`, { fields: ['tags'] })).status).toBe(422);
    expect((await c.post(`/api/admin/imports/${job.id}/reject`, {})).status).toBe(200);
    expect((await c.post(`/api/admin/imports/${job.id}/reject`, {})).status).toBe(409);
    expect((await c.post(`/api/admin/imports/${job.id}/apply`, { fields: ['name'] })).status).toBe(409);
  });

  it('blocks private addresses, odd schemes and non-HTML content without fetching', async () => {
    const c = await withImports();
    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest/', 'https://localhost/x', 'ftp://example.com/', 'https://example.com:8443/']) {
      const r = await c.post('/api/admin/imports/url', { url }); expect(r.status, url).toBe(422);
    }
    htmlFor['https://example.com/data.json'] = { type: 'application/json', html: '{}' };
    expect((await c.post('/api/admin/imports/url', { url: 'https://example.com/data.json' })).status).toBe(422);
    expect((await c.post('/api/admin/imports/url', { url: 'https://example.com/missing' })).status).toBe(422);
  });

  it('requires an admin session and CSRF', async () => {
    const anon = client(t.app);
    expect((await anon.post('/api/admin/imports/url', { url: 'https://example.com/' })).status).toBe(401);
    const c = await withImports(); c.setCsrf('wrong');
    expect((await c.post('/api/admin/imports/url', { url: 'https://example.com/' })).status).toBe(403);
  });
});

describe('Git import (GitHub)', () => {
  it('reads only allow-listed files, proposes evidenced technologies, and sends the token only to api.github.com', async () => {
    const c = await withImports();
    ghMeta = { name: 'atlas', description: 'Maps from open data', homepage: 'https://atlas.example', topics: ['maps'], language: 'JavaScript' };
    ghFiles = { 'README.md': '# Atlas\n\nDraws maps.', 'package.json': JSON.stringify({ name: 'atlas', dependencies: { hono: '^4' } }), '.env': 'SECRET=1' };
    const r = await c.post('/api/admin/imports/git', { url: 'https://github.com/Octo/Atlas' });
    expect(r.status).toBe(201); const job = (await json(r)).data;
    expect(job.sourceKey).toBe('github:octo/atlas');
    expect(job.proposed).toMatchObject({ name: 'Atlas', externalUrl: 'https://atlas.example', technologies: ['Hono', 'JavaScript'], tags: ['maps'] });
    expect(job.evidence.technologies.JavaScript).toBe('GitHub primary language');
    expect(ghCalls.every((x) => new URL(x.url).host === 'api.github.com' && x.auth === 'Bearer ghp_test_token')).toBe(true);
    expect(ghCalls.some((x) => x.url.includes('.env'))).toBe(false);
  });
  it('rejects other hosts, lookalikes and missing repositories', async () => {
    const c = await withImports();
    for (const url of ['https://gitlab.com/o/r', 'https://github.com.evil.test/o/r', 'http://github.com/o/r']) expect((await c.post('/api/admin/imports/git', { url })).status, url).toBe(422);
    expect(ghCalls).toHaveLength(0);
    expect((await c.post('/api/admin/imports/git', { url: 'https://github.com/o/missing' })).status).toBe(422);
  });
});

describe('File archive import', () => {
  const zip = (files, name = 'atlas') => buildZip(files.map(([n, d]) => ({ name: `${name}/${n}`, data: d })));
  const send = (c, buf, q = '') => c.post(`/api/admin/imports/archive${q}`, buf, { raw: true, headers: { 'content-type': 'application/zip' } });

  it('identifies an archive by its package name, not its content, so a new upload syncs the same project', async () => {
    const c = await withImports();
    const v1 = zip([['README.md', '# Atlas\n\nFirst.'], ['package.json', '{"name":"atlas","description":"Maps v1","dependencies":{"astro":"4"}}'], ['src/index.js', 'x']]);
    const job = (await json(await send(c, v1))).data;
    expect(job.sourceKey).toBe('archive:atlas');
    const p = (await json(await c.post(`/api/admin/imports/${job.id}/apply`, { fields: ['name', 'summary', 'technologies'] }))).data.project;
    const v2 = zip([['README.md', '# Atlas\n\nSecond.'], ['package.json', '{"name":"atlas","description":"Maps v2","dependencies":{"astro":"5","hono":"4"}}']], 'atlas-main');
    const again = (await json(await send(c, v2))).data;
    expect(again.matchedProject.id).toBe(p.id);
    expect(again.diff.map((d) => d.field).sort()).toEqual(['description', 'summary', 'technologies']);
    const done = (await json(await c.post(`/api/admin/imports/${again.id}/apply`, { fields: ['summary', 'technologies'] }))).data.project;
    expect(done).toMatchObject({ id: p.id, slug: p.slug, summary: 'Maps v2', technologies: ['Astro', 'Hono'] });
  });

  it('rejects traversal, symlink-style and bomb archives with the reasons, and creates nothing', async () => {
    const c = await withImports();
    const evil = buildZip([{ name: '../evil.txt', data: 'x' }, { name: 'README.md', data: '# A' }]);
    const r = await send(c, evil); expect(r.status).toBe(422);
    const j = await json(r); expect(j.error.code).toBe('ARCHIVE_REJECTED'); expect(j.error.details.some((d) => /PATH_TRAVERSAL/.test(d.message))).toBe(true);
    const bomb = buildZip([{ name: 'README.md', data: Buffer.alloc(5 * 1024 * 1024, 0x41) }]);
    expect((await send(c, bomb)).status).toBe(422);
    expect((await send(c, Buffer.from('not a zip at all, but long enough to scan for a header'))).status).toBe(422);
    expect((await json(await c.get('/api/admin/imports'))).data).toHaveLength(0);
  });

  it('ignores source files and requires a README or manifest', async () => {
    const c = await withImports();
    expect((await send(c, zip([['src/index.js', 'console.log(1)'], ['LICENSE', 'MIT']]))).status).toBe(422);
    const ok = await send(c, zip([['README.md', '# Only readme'], ['src/secret.js', 'process.env.X']]));
    expect(ok.status).toBe(201); expect(JSON.stringify((await json(ok)).data)).not.toMatch(/secret|process\.env/);
  });

  it('falls back to the archive file name when nothing else identifies it, and refuses when nothing does', async () => {
    const c = await withImports();
    const flat = buildZip([{ name: 'README.txt', data: 'Just text, no heading.' }]);
    const r = await send(c, flat, '?filename=my-tool.zip'); expect(r.status).toBe(201); expect((await json(r)).data.sourceKey).toBe('archive:my-tool');
    expect((await send(c, flat)).status).toBe(422);
  });
});

describe('plumbing', () => {
  it('lists jobs newest first and 404s unknown ids', async () => {
    const c = await withImports(); htmlFor['https://example.com/a'] = page(); htmlFor['https://example.com/b'] = page({ title: 'B' });
    await c.post('/api/admin/imports/url', { url: 'https://example.com/a' }); await c.post('/api/admin/imports/url', { url: 'https://example.com/b' });
    const list = (await json(await c.get('/api/admin/imports'))).data; expect(list.map((j) => j.sourceKey)).toEqual(['url:example.com/b', 'url:example.com/a']);
    expect((await c.get('/api/admin/imports/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await c.get('/api/admin/imports/nope')).status).toBe(404);
  });
  it('blocks syncing into a deleted project and says so', async () => {
    const c = await withImports(); htmlFor['https://example.com/a'] = page();
    const job = (await json(await c.post('/api/admin/imports/url', { url: 'https://example.com/a' }))).data;
    const p = (await json(await c.post(`/api/admin/imports/${job.id}/apply`, { fields: ['name'] }))).data.project;
    await c.del(`/api/admin/projects/${p.id}`);
    const r = await c.post('/api/admin/imports/url', { url: 'https://example.com/a' });
    expect(r.status).toBe(409); expect((await json(r)).error.code).toBe('SOURCE_PROJECT_DELETED');
  });
});

describe('scheduled re-sync', () => {
  const U = 'https://example.com/atlas';
  async function setup() {
    const { createApp } = await import('../../server/src/app/createApp.js');
    const built = createApp({ config: t.config, db: t.db, pool: t.pool, cache: t.cache, storage: { put: async () => {}, get: async () => Buffer.alloc(0) }, logger: { error() {}, warn() {}, log() {} },
      integrations: { imports: { fetcher, githubFetch, githubToken: async () => null } } });
    const c = client(built.app); await c.login();
    htmlFor[U] = page(); const job = (await json(await c.post('/api/admin/imports/url', { url: U }))).data;
    await c.post(`/api/admin/imports/${job.id}/apply`, { fields: Object.keys(job.proposed) });
    return { c, imports: built.services.imports };
  }
  const age = (days) => t.pool.query(`update project_sources set last_synced_at = now() - ($1 * interval '1 day')`, [days]);
  const pendingCount = async () => (await t.pool.query(`select count(*)::int n from project_sync_jobs where status = 'PENDING_REVIEW'`)).rows[0].n;

  it('leaves recently synced sources alone', async () => {
    const { imports } = await setup();
    expect(await imports.resyncDue()).toMatchObject({ checked: 0, queued: 0 });
  });
  it('queues a review job when a due source changed, and never applies it', async () => {
    const { c, imports } = await setup(); await age(10);
    htmlFor[U] = page({ title: 'Atlas Maps 2', desc: 'A faster mapping tool.' });
    expect(await imports.resyncDue()).toMatchObject({ checked: 1, queued: 1, unchanged: 0 });
    expect(await pendingCount()).toBe(1);
    const list = (await json(await c.get('/api/admin/projects'))).data;
    expect(JSON.stringify(list)).not.toContain('Atlas Maps 2');
    expect((await imports.resyncDue()).skipped).toBe(1); expect(await pendingCount()).toBe(1);
  });
  it('records unchanged sources without leaving noise, and survives unreachable ones', async () => {
    const { imports } = await setup(); await age(10);
    expect(await imports.resyncDue()).toMatchObject({ checked: 1, unchanged: 1, queued: 0 }); expect(await pendingCount()).toBe(0);
    expect((await t.pool.query(`select count(*)::int n from project_sync_jobs`)).rows[0].n).toBe(1);
    expect(await imports.resyncDue()).toMatchObject({ checked: 0 });
    await age(10); delete htmlFor[U];
    expect(await imports.resyncDue()).toMatchObject({ checked: 1, failed: 1, queued: 0 });
  });
  it('skips deleted projects and respects the per-run limit', async () => {
    const { c, imports } = await setup(); await age(10);
    expect(await imports.resyncDue({ limit: 0 })).toMatchObject({ checked: 0 });
    const p = (await json(await c.get('/api/admin/projects'))).data; const id = (p.items ?? p)[0].id;
    await c.del(`/api/admin/projects/${id}`);
    expect(await imports.resyncDue()).toMatchObject({ checked: 0, skipped: 1 });
  });
});
