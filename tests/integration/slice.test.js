import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, png, projectBody, ORIGIN } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const mk = async (c, o = {}) => (await (await c.post('/api/admin/projects', projectBody(o))).json()).data;
const publish = async (c, p) => (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version })).json()).data;

describe('authentication & session security', () => {
  it('rejects unauthenticated admin API calls', async () => {
    for (const [m, u] of [['GET', '/api/admin/projects'], ['GET', '/api/admin/dashboard'], ['GET', '/api/admin/inquiries'], ['POST', '/api/admin/media']]) {
      const r = await t.app.request(u, { method: m, headers: { origin: ORIGIN } });
      expect(r.status, `${m} ${u}`).toBe(401);
    }
  });
  it('logs in, sets HttpOnly SameSite=Strict cookie, and stores only a hash of the token', async () => {
    const c = client(t.app); const { res, json } = await c.login();
    expect(res.status).toBe(200);
    const sc = res.headers.get('set-cookie'); expect(sc).toMatch(/HttpOnly/i); expect(sc).toMatch(/SameSite=Strict/i);
    const token = sc.split(';')[0].split('=')[1];
    const { rows } = await t.pool.query('select token_hash from sessions');
    expect(rows[0].token_hash).not.toContain(token); expect(json.data.csrfToken).toBeTruthy();
  });
  it('gives a generic error for wrong password and unknown user', async () => {
    const c = client(t.app);
    const a = await c.login({ email: OWNER.email, password: 'nope-nope-nope' }); const b = await c.login({ email: 'x@y.test', password: 'nope-nope-nope' });
    expect([a.res.status, b.res.status]).toEqual([401, 401]); expect(a.json).toEqual(b.json);
  });
  it('locks the account after 5 failures', async () => {
    const c = client(t.app);
    for (let i = 0; i < 5; i++) await c.login({ email: OWNER.email, password: 'wrong-password-1' });
    const r = await c.login(OWNER); expect(r.res.status).toBe(429); expect(r.json.error.code).toBe('ACCOUNT_LOCKED');
  });
  it('blocks state-changing calls without CSRF token or with a foreign Origin', async () => {
    const c = await admin();
    const noCsrf = await c.post('/api/admin/projects', projectBody(), { headers: { 'x-csrf-token': 'bad' } });
    expect(noCsrf.status).toBe(403);
    const badOrigin = await c.post('/api/admin/projects', projectBody(), { headers: { origin: 'https://evil.example' } });
    expect(badOrigin.status).toBe(403);
    const ok = await c.post('/api/admin/projects', projectBody()); expect(ok.status).toBe(201);
  });
  it('a CSRF token from one session does not work on another', async () => {
    const a = await admin(); const b = client(t.app); await b.login(); const aToken = (await (await a.get('/api/admin/auth/session')).json()).data.csrfToken;
    b.setCsrf(aToken); expect((await b.post('/api/admin/projects', projectBody())).status).toBe(403);
  });
  it('logout revokes the session server-side', async () => {
    const c = await admin(); const cookie = c.cookie; await c.post('/api/admin/auth/logout');
    const r = await t.app.request('/api/admin/projects', { headers: { cookie } }); expect(r.status).toBe(401);
  });
  it('enforces TOTP once enabled and revokes other sessions on enrollment', async () => {
    const { totpAt } = await import('../../server/src/core/crypto.js');
    const other = await admin(); const c = await admin();
    const { secret } = (await (await c.post('/api/admin/auth/totp/setup')).json()).data;
    expect((await c.post('/api/admin/auth/totp/confirm', { code: '000000' })).status).toBe(422);
    expect((await c.post('/api/admin/auth/totp/confirm', { code: totpAt(secret) })).status).toBe(200);
    expect((await other.get('/api/admin/projects')).status).toBe(401);
    const fresh = client(t.app);
    expect((await fresh.login(OWNER)).json.error.code).toBe('TOTP_REQUIRED');
    expect((await fresh.login({ ...OWNER, totp: '123456' })).res.status).toBe(401);
    expect((await fresh.login({ ...OWNER, totp: totpAt(secret) })).res.status).toBe(401);
    expect((await fresh.login({ ...OWNER, totp: totpAt(secret, Date.now() + 30_000) })).res.status).toBe(200);
  });
});

describe('project visibility (blueprint §1.2 / §5 boundaries)', () => {
  it('drafts never appear in public list or detail', async () => {
    const c = await admin(); await mk(c);
    const list = await (await t.app.request('/api/v1/projects')).json();
    expect(list.data.items).toHaveLength(0);
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(404);
  });
  it('new projects must start as DRAFT, and publishing needs a summary', async () => {
    const c = await admin();
    expect((await c.post('/api/admin/projects', projectBody({ publicationStatus: 'PUBLISHED' }))).status).toBe(422);
    const p = await mk(c, { summary: '' });
    const r = await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
    expect(r.status).toBe(422); expect((await r.json()).error.code).toBe('NOT_PUBLISHABLE');
  });
  it('published is listed; unlisted is reachable by URL but not listed; restricted is invisible', async () => {
    const c = await admin();
    const a = await publish(c, await mk(c));
    const u = await mk(c, { name: 'Hidden', slug: 'hidden' });
    await c.patch(`/api/admin/projects/${u.id}`, { publicationStatus: 'UNLISTED', expectedVersion: u.version });
    const r = await mk(c, { name: 'Secret', slug: 'secret' });
    await c.patch(`/api/admin/projects/${r.id}`, { publicationStatus: 'RESTRICTED', expectedVersion: r.version });
    const list = (await (await t.app.request('/api/v1/projects')).json()).data;
    expect(list.items.map((i) => i.slug)).toEqual(['atlas']); expect(list.total).toBe(1);
    expect((await t.app.request('/api/v1/projects/hidden')).status).toBe(200);
    expect((await t.app.request('/api/v1/projects/secret')).status).toBe(404);
    const q = (await (await t.app.request('/api/v1/projects?q=Secret')).json()).data; expect(q.items).toHaveLength(0);
    expect(JSON.stringify(list)).not.toMatch(/Secret|publicationStatus/);
    expect(a.publishedAt).toBeTruthy();
  });
  it('archived published projects answer 410, deleted ones 404', async () => {
    const c = await admin(); const p = await publish(c, await mk(c));
    await c.patch(`/api/admin/projects/${p.id}`, { lifecycleStatus: 'ARCHIVED', expectedVersion: p.version + 0 }).then(async (r) => { if (r.status === 409) { const cur = (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data; await c.patch(`/api/admin/projects/${p.id}`, { lifecycleStatus: 'ARCHIVED', expectedVersion: cur.version }); } });
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(410);
    expect((await (await t.app.request('/api/v1/projects')).json()).data.items).toHaveLength(0);
    await c.del(`/api/admin/projects/${p.id}`); expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(404);
  });
  it('related projects only include publicly listed projects', async () => {
    const c = await admin();
    const a = await publish(c, await mk(c, { technologies: ['postgres'], category: 'tools' }));
    const b = await publish(c, await mk(c, { name: 'Beta', slug: 'beta', technologies: ['postgres'], category: 'tools' }));
    const d = await mk(c, { name: 'Draft', slug: 'draft', technologies: ['postgres'], category: 'tools' });
    const rel = (await (await t.app.request('/api/v1/projects/atlas')).json()).data.related;
    expect(rel.map((x) => x.slug)).toEqual(['beta']); expect(b.id).toBeTruthy(); expect(d.id).toBeTruthy(); expect(a.id).toBeTruthy();
  });
});

describe('data integrity', () => {
  it('rejects duplicate slugs, stale versions, and slug changes after publication', async () => {
    const c = await admin(); const p = await mk(c);
    expect((await c.post('/api/admin/projects', projectBody())).status).toBe(409);
    const ok = await c.patch(`/api/admin/projects/${p.id}`, { name: 'Atlas 2', expectedVersion: 1 }); expect(ok.status).toBe(200);
    const stale = await c.patch(`/api/admin/projects/${p.id}`, { name: 'Atlas 3', expectedVersion: 1 });
    expect(stale.status).toBe(409); expect((await stale.json()).error.code).toBe('VERSION_CONFLICT');
    const cur = (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data; await publish(c, cur);
    const cur2 = (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data;
    const slug = await c.patch(`/api/admin/projects/${p.id}`, { slug: 'renamed', expectedVersion: cur2.version });
    expect(slug.status).toBe(409); expect((await slug.json()).error.code).toBe('SLUG_LOCKED');
  });
  it('validates input with structured details and rejects unknown fields', async () => {
    const c = await admin();
    const r = await c.post('/api/admin/projects', { name: '', slug: 'Bad Slug', evil: 1 });
    expect(r.status).toBe(422); const j = await r.json(); expect(j.error.code).toBe('VALIDATION_FAILED'); expect(j.error.details.length).toBeGreaterThan(0);
    expect((await c.post('/api/admin/projects', { ...projectBody(), coverMediaId: crypto.randomUUID() })).status).toBe(422);
  });
  it('rejects non-image, private and unprocessed project cover/share media', async () => {
    const c = await admin();
    const makeMedia = async ({ kind = 'IMAGE', isPrivate = false, processingStatus = 'READY' } = {}) => (await t.pool.query(
      `insert into media (storage_key, mime_type, byte_size, sha256, kind, is_private, processing_status) values ($1, $2, 12, $3, $4, $5, $6) returning id`,
      [`test/${crypto.randomUUID()}`, kind === 'IMAGE' ? 'image/png' : 'application/pdf', randomBytes(32).toString('hex'), kind, isPrivate, processingStatus],
    )).rows[0].id;
    const document = await makeMedia({ kind: 'DOCUMENT' });
    const privateImage = await makeMedia({ isPrivate: true });
    const processingImage = await makeMedia({ processingStatus: 'PROCESSING' });
    for (const id of [document, privateImage, processingImage]) {
      expect((await c.post('/api/admin/projects', { ...projectBody(), coverMediaId: id })).status).toBe(422);
      expect((await c.post('/api/admin/projects', { ...projectBody(), ogImageMediaId: id })).status).toBe(422);
    }
    const p = await mk(c, { slug: 'without-cover' });
    expect((await c.patch(`/api/admin/projects/${p.id}`, { coverMediaId: document, expectedVersion: p.version })).status).toBe(422);
    const valid = (await (await c.post('/api/admin/media?alt=Valid%20cover', await png(), { raw: true })).json()).data;
    const withCover = await mk(c, { slug: 'with-cover', coverMediaId: valid.id });
    await t.pool.query(`update media set processing_status = 'PROCESSING' where id = $1`, [valid.id]);
    expect((await c.patch(`/api/admin/projects/${withCover.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: withCover.version })).status).toBe(422);
  });

  it('writes audit records without secrets', async () => {
    const c = await admin(); await mk(c);
    const { rows } = await t.pool.query('select action, metadata from audit_logs order by id');
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['auth.login', 'project.create']));
    expect(JSON.stringify(rows)).not.toMatch(/password|token|secret/i);
  });
  it('paginates with a stable keyset cursor', async () => {
    const c = await admin();
    for (const n of ['a', 'b', 'c', 'd', 'e']) await publish(c, await mk(c, { name: `P-${n}`, slug: `p-${n}` }));
    const seen = []; let cursor = '';
    for (let i = 0; i < 5; i++) {
      const d = (await (await t.app.request(`/api/v1/projects?limit=2&sort=alpha${cursor ? `&cursor=${cursor}` : ''}`)).json()).data;
      seen.push(...d.items.map((x) => x.slug)); if (!d.nextCursor) break; cursor = d.nextCursor;
    }
    expect(seen).toEqual(['p-a', 'p-b', 'p-c', 'p-d', 'p-e']);
    expect((await t.app.request('/api/v1/projects?cursor=garbage')).status).toBe(400);
  });
});

describe('cache consistency', () => {
  it('serves cached data and invalidates on edit', async () => {
    const c = await admin(); const p = await publish(c, await mk(c));
    const first = (await (await t.app.request('/api/v1/projects/atlas')).json()).data.project.name;
    await t.app.request('/api/v1/projects/atlas'); expect(t.cache.stats.hits).toBeGreaterThan(0);
    await c.patch(`/api/admin/projects/${p.id}`, { name: 'Atlas Renamed', expectedVersion: (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data.version });
    expect(first).toBe('Atlas');
    expect((await (await t.app.request('/api/v1/projects/atlas')).json()).data.project.name).toBe('Atlas Renamed');
  });
  it('invalidates a second application instance through LISTEN/NOTIFY', async () => {
    const { createCache } = await import('../../server/src/modules/cache/cache.js');
    const other = createCache({ pool: t.pool, connectionString: t.DATABASE_URL }); await other.start();
    await other.remember('k', ['project:atlas'], async () => 'stale');
    await t.cache.invalidate(['project:atlas']);
    await new Promise((r) => setTimeout(r, 300));
    expect(await other.remember('k', ['project:atlas'], async () => 'fresh')).toBe('fresh');
    await other.stop();
  });
});

describe('inquiries → CRM', () => {
  it('stores project context, snapshots name/URL, and drops non-public starred ids', async () => {
    const c = await admin(); const a = await publish(c, await mk(c)); const d = await mk(c, { name: 'Draft', slug: 'draft' });
    const r = await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ada', email: 'Ada@Example.com', message: 'I would like a similar build.', projectId: a.id, starredProjectIds: [a.id, d.id] }) });
    expect(r.status).toBe(202);
    const list = (await (await c.get('/api/admin/inquiries')).json()).data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ projectId: a.id, projectName: 'Atlas', projectUrl: '/projects/atlas', status: 'NEW', email: 'ada@example.com', starredProjectIds: [a.id] });
    expect((await (await c.get('/api/admin/dashboard')).json()).data.inquiries.unread).toBe(1);
    const upd = await c.patch(`/api/admin/inquiries/${list[0].id}`, { status: 'REPLIED' }); expect((await upd.json()).data.status).toBe('REPLIED');
    expect((await c.patch(`/api/admin/inquiries/${list[0].id}`, { status: 'WHATEVER' })).status).toBe(422);
  });
  it('rejects inquiries about non-public projects without confirming they exist', async () => {
    const c = await admin(); const d = await mk(c);
    const r = await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'A', email: 'a@b.co', message: 'hello there friend', projectId: d.id }) });
    expect(r.status).toBe(422);
  });
  it('silently discards honeypot submissions and rate-limits floods', async () => {
    const body = (extra) => JSON.stringify({ name: 'Bot', email: 'bot@x.co', message: 'buy cheap things now', ...extra });
    const hp = await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body({ website: 'http://spam' }) });
    expect(hp.status).toBe(202); expect((await t.pool.query('select count(*)::int n from contact_messages')).rows[0].n).toBe(0);
    let last; for (let i = 0; i < 8; i++) last = await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body() });
    expect(last.status).toBe(429);
  });
});

describe('media pipeline', () => {
  it('rejects non-images, spoofed content types and oversize files', async () => {
    const c = await admin();
    const text = await c.post('/api/admin/media', Buffer.from('<svg onload=alert(1)>'), { raw: true, headers: { 'content-type': 'image/png' } });
    expect(text.status).toBe(415);
    const truncated = (await png()).subarray(0, 30);
    expect((await c.post('/api/admin/media', truncated, { raw: true })).status).toBe(422);
    expect((await c.post('/api/admin/media', Buffer.alloc(7 * 1024 * 1024, 1), { raw: true })).status).toBe(413);
  });
  it('re-encodes to WebP; cover is public only while its project is public', async () => {
    const c = await admin();
    const up = await c.post('/api/admin/media?alt=Atlas%20cover', await png(64, 48), { raw: true }); expect(up.status).toBe(201);
    const m = (await up.json()).data; expect(m.mimeType).toBe('image/webp');
    const p = await mk(c, { coverMediaId: m.id });
    expect((await t.app.request(`/media/${m.id}`)).status).toBe(404);
    const pub = await publish(c, p);
    const r = await t.app.request(`/media/${m.id}`); expect(r.status).toBe(200); expect(r.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await r.arrayBuffer()).subarray(8, 12).toString()).toBe('WEBP');
    expect((await (await t.app.request('/api/v1/projects/atlas')).json()).data.project.coverUrl).toBe(`/media/${m.id}`);
    await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'DRAFT', expectedVersion: pub.version });
    expect((await t.app.request(`/media/${m.id}`)).status).toBe(404);
  });
  it('a media row whose file is missing from storage is a clean 404, not a 500', async () => {
    const c = await admin();
    const m = (await (await c.post('/api/admin/media', await png(64, 48), { raw: true })).json()).data;
    const p = await mk(c, { coverMediaId: m.id }); await publish(c, p);
    expect((await t.app.request(`/media/${m.id}`)).status).toBe(200);
    await fs.rm(t.dir, { recursive: true, force: true });
    for (const url of [`/media/${m.id}`, `/api/admin/media/${m.id}/raw`]) {
      const r = await (url.startsWith('/api') ? c.get(url) : t.app.request(url));
      expect(r.status).toBe(404);
      expect((await r.json()).error.code).toBe('NOT_FOUND');
    }
  });
});

describe('preview, analytics, headers', () => {
  it('signed preview shows drafts, expires, and rejects tampering', async () => {
    const c = await admin(); const p = await mk(c);
    const { url } = (await (await c.post(`/api/admin/projects/${p.id}/preview-link`)).json()).data;
    const api = url.replace('/preview/', '/api/v1/preview/projects/');
    expect((await t.app.request(api)).status).toBe(404); // the link alone grants nothing
    const ok = await c.get(api); expect(ok.status).toBe(200); expect(ok.headers.get('cache-control')).toBe('no-store'); expect(ok.headers.get('x-robots-tag')).toMatch(/noindex/);
    expect((await c.get(api.replace(/sig=.{4}/, 'sig=aaaa'))).status).toBe(404);
    expect((await c.get(api.replace(/exp=\d+/, `exp=${Date.now() - 1000}`))).status).toBe(404);
  });
  it('records anonymous events with no raw identifiers and ignores non-public projects', async () => {
    const c = await admin(); const a = await publish(c, await mk(c)); const d = await mk(c, { name: 'Draft', slug: 'draft' });
    const ev = (projectId) => t.app.request('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (iPhone) Safari' }, body: JSON.stringify({ type: 'PROJECT_VIEW', projectId, visitId: 'visit-abcdef123' }) });
    expect((await ev(a.id)).status).toBe(204); await ev(a.id); await ev(d.id);
    const { rows } = await t.pool.query('select * from analytics_events');
    expect(rows).toHaveLength(2); expect(rows[0].device).toBe('mobile'); expect(rows[0].session_hash).not.toContain('visit-abcdef123');
    expect(Object.keys(rows[0])).not.toContain('ip');
    const dash = (await (await c.get('/api/admin/dashboard')).json()).data;
    expect(dash.traffic).toMatchObject({ projectViewsToday: 2, sameDayUniqueVisitsToday: 1 }); expect(dash.projects.byPublication).toMatchObject({ PUBLISHED: 1, DRAFT: 1 });
  });
  it('sets security headers and noindex on admin surfaces', async () => {
    const r = await t.app.request('/backdoor');
    expect(r.status).toBe(200); expect(r.headers.get('x-robots-tag')).toMatch(/noindex/);
    expect(r.headers.get('content-security-policy')).toMatch(/script-src 'self'; /); expect(r.headers.get('content-security-policy')).not.toMatch(/unsafe-inline/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await t.app.request('/backdoor/..%2F..%2Fpackage.json')).headers.get('content-type')).toMatch(/html/);
  });
  it('health reports postgres and the invalidation listener', async () => {
    const j = await (await t.app.request('/api/v1/health')).json(); expect(j).toMatchObject({ status: 'ok', checks: { postgres: true, cacheInvalidationListener: true } });
  });
});

describe('regression: partial updates', () => {
  it('PATCH changes only the fields sent and never resets omitted ones to defaults', async () => {
    const c = await admin();
    const p = await mk(c, { summary: 'Keep me', tags: ['a', 'b'], technologies: ['node'], category: 'tools', isFeatured: true });
    const r = await c.patch(`/api/admin/projects/${p.id}`, { name: 'Renamed', expectedVersion: p.version });
    const u = (await r.json()).data;
    expect(u).toMatchObject({ name: 'Renamed', summary: 'Keep me', tags: ['a', 'b'], technologies: ['node'], category: 'tools', isFeatured: true, publicationStatus: 'DRAFT', version: p.version + 1 });
  });
});
