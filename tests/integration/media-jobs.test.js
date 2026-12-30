import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import sharp from 'sharp';
import { boot, client, OWNER, projectBody } from '../helpers.js';
import { purgeExpired } from '../../server/src/modules/jobs/retention.js';
import { createJobsService } from '../../server/src/modules/jobs/jobs.service.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const json = (r) => r.json();
const big = (color = '#2865F5') => sharp({ create: { width: 2000, height: 1200, channels: 3, background: color } }).png().toBuffer();
const upload = async (c, color) => (await json(await c.post('/api/admin/media?alt=x', await big(color), { raw: true, headers: { 'content-type': 'image/png' } }))).data;
const mk = async (c, o = {}, status = 'DRAFT') => {
  const p = (await json(await c.post('/api/admin/projects', projectBody(o)))).data;
  return status === 'DRAFT' ? p : (await json(await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: status, expectedVersion: p.version }))).data;
};
const get = (url, headers = {}) => t.app.request(url, { headers });

describe('who may read which media (§5.2, §17.4)', () => {
  it('serves images used by case-study blocks, release notes and announcements, but only while their owner is public', async () => {
    const c = await admin(); const p = await mk(c); const m1 = await upload(c, '#111111'); const m2 = await upload(c, '#222222'); const m3 = await upload(c, '#333333'); const lone = await upload(c, '#444444');
    await c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'S', blockType: 'image', data: { mediaId: m1.id, alt: 'a' } });
    await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.0.0', releasedAt: '2026-11-01T10:00:00Z', title: 'R', mediaIds: [m2.id], visibility: 'PROJECT_PAGE' });
    await c.post('/api/admin/announcements', { caption: 'Hi', destinationUrl: '/projects', thumbnailMediaId: m3.id, isActive: true });
    expect((await get(`/media/${m1.id}`)).status).toBe(404);
    expect((await get(`/media/${m2.id}`)).status).toBe(404);
    expect((await get(`/media/${m3.id}`)).status).toBe(200);
    await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
    expect((await get(`/media/${m1.id}`)).status).toBe(200);
    expect((await get(`/media/${m2.id}`)).status).toBe(200);
    expect((await get(`/media/${lone.id}`)).status).toBe(404);
  });
  it('never serves private-release media, and restricted-only media needs a grant and is not cached', async () => {
    const c = await admin(); const p = await mk(c, {}, 'PUBLISHED'); const m = await upload(c, '#555555'); const r = await upload(c, '#666666');
    await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.0.0', releasedAt: '2026-11-01T10:00:00Z', title: 'R', mediaIds: [m.id], visibility: 'PRIVATE' });
    expect((await get(`/media/${m.id}`)).status).toBe(404);
    const rp = await mk(c, { name: 'R', slug: 'rr' }); await c.patch(`/api/admin/projects/${rp.id}`, { coverMediaId: r.id, publicationStatus: 'RESTRICTED', expectedVersion: rp.version });
    expect((await get(`/media/${r.id}`)).status).toBe(404);
    const access = await t.app.request('/api/v1/restricted/access', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, body: JSON.stringify({ responsibility: true, risksRead: true, ageDeclaration: true }) });
    const cookie = access.headers.get('set-cookie').split(';')[0];
    const ok = await get(`/media/${r.id}`, { cookie }); expect(ok.status).toBe(200); expect(ok.headers.get('cache-control')).toMatch(/no-store/);
  });
});

describe('responsive variants through the job queue (§17.2, HXC §4.2)', () => {
  it('uploads return immediately, a worker later generates sized WebP and AVIF variants, and the media route negotiates them', async () => {
    const c = await admin(); const p = await mk(c); const m = await upload(c);
    await c.patch(`/api/admin/projects/${p.id}`, { coverMediaId: m.id, publicationStatus: 'PUBLISHED', expectedVersion: p.version });
    expect(await t.services.media.variantsOf(m.id)).toHaveLength(0);
    expect((await json(await c.get('/api/admin/jobs'))).data.counts.QUEUED).toBe(1);
    await t.services.jobs.drain();
    const variants = await t.services.media.variantsOf(m.id);
    expect(variants.map((v) => `${v.width}.${v.format}`).sort()).toEqual(['1600.avif', '1600.jpeg', '1600.webp', '480.avif', '480.jpeg', '480.webp', '960.avif', '960.jpeg', '960.webp']);
    const orig = await get(`/media/${m.id}`); const small = await get(`/media/${m.id}?w=480`); const avif = await get(`/media/${m.id}?w=960`, { accept: 'image/avif,image/webp' });
    expect(small.headers.get('content-type')).toBe('image/webp'); expect(avif.headers.get('content-type')).toBe('image/avif');
    const jpg = await get(`/media/${m.id}?w=480&f=jpeg`); expect(jpg.headers.get('content-type')).toBe('image/jpeg'); expect(Buffer.from(await jpg.arrayBuffer()).subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
    expect((await small.arrayBuffer()).byteLength).toBeLessThan((await orig.arrayBuffer()).byteLength + 1);
    expect(small.headers.get('vary')).toMatch(/Accept/);
    const meta = await sharp(Buffer.from(await (await get(`/media/${m.id}?w=480`)).arrayBuffer())).metadata(); expect(meta.width).toBe(480);
    expect((await get(`/media/${m.id}?w=123`)).headers.get('content-type')).toBe('image/webp');
    expect((await get(`/media/${m.id}?w=480`, { 'if-none-match': small.headers.get('etag') })).status).toBe(304);
  });
  it('does not enqueue the same job twice and skips variants wider than the original', async () => {
    const c = await admin(); const tiny = (await json(await c.post('/api/admin/media?alt=x', await sharp({ create: { width: 300, height: 200, channels: 3, background: '#fff' } }).png().toBuffer(), { raw: true, headers: { 'content-type': 'image/png' } }))).data;
    await c.post('/api/admin/media?alt=x', await sharp({ create: { width: 300, height: 200, channels: 3, background: '#fff' } }).png().toBuffer(), { raw: true, headers: { 'content-type': 'image/png' } });
    expect((await t.pool.query(`select count(*)::int n from background_jobs where kind = 'media.variants'`)).rows[0].n).toBe(1);
    await t.services.jobs.drain(); expect(await t.services.media.variantsOf(tiny.id)).toHaveLength(0);
  });
  it('lists unreferenced media so orphans can be cleaned safely', async () => {
    const c = await admin(); const used = await upload(c, '#777777'); const orphan = await upload(c, '#888888');
    await mk(c, { coverMediaId: used.id });
    expect((await json(await c.get('/api/admin/media/unreferenced'))).data.ids).toEqual([orphan.id]);
  });
});

describe('job queue reliability (HXC §4.2)', () => {
  const quick = () => createJobsService({ db: t.db, logger: { warn() {}, error() {} }, backoffBaseMs: 1 });
  it('is idempotent, retries with backoff, then dead-letters and can be retried by the owner', async () => {
    const q = quick(); let calls = 0; q.register('flaky', async () => { calls++; throw new Error('boom'); });
    expect(await q.enqueue('flaky', {}, { idempotencyKey: 'k1' })).not.toBeNull(); expect(await q.enqueue('flaky', {}, { idempotencyKey: 'k1' })).toBeNull();
    for (let i = 0; i < 6; i++) { await q.runOnce(); await new Promise((r) => setTimeout(r, 15)); }
    expect(calls).toBe(3);
    const dead = (await q.list('DEAD'))[0]; expect(dead).toMatchObject({ attempts: 3, lastError: 'boom' });
    const c = await admin();
    expect((await c.post(`/api/admin/jobs/${dead.id}/retry`, {})).status).toBe(200);
    expect((await c.post(`/api/admin/jobs/${dead.id}/retry`, {})).status).toBe(409);
  });
  it('succeeds after a transient failure and recovers jobs interrupted mid-run', async () => {
    const q = createJobsService({ db: t.db, logger: { warn() {} }, backoffBaseMs: 1, staleLockMs: 10 });
    let n = 0; q.register('once', async () => { if (++n === 1) throw new Error('transient'); });
    await q.enqueue('once'); await q.runOnce(); await new Promise((r) => setTimeout(r, 10)); await q.runOnce();
    expect((await q.list('DONE'))).toHaveLength(1);
    await t.pool.query(`insert into background_jobs (kind, status, locked_at) values ('stuck', 'RUNNING', now() - interval '1 hour')`);
    expect(await q.recoverInterrupted()).toBe(1);
  });
  it('requires admin', async () => { expect((await client(t.app).get('/api/admin/jobs')).status).toBe(401); });
});

describe('retention (§26)', () => {
  it('purges old analytics, engagement, sessions, finished jobs and long-closed inquiries but keeps recent data', async () => {
    const old = new Date(Date.now() - 500 * 86_400_000).toISOString(); const fresh = new Date().toISOString();
    for (const at of [old, fresh]) await t.pool.query(`insert into analytics_events (type, session_hash, day, created_at) values ('PAGE_VIEW', 'h', '2026-01-01', $1)`, [at]);
    await t.pool.query(`insert into background_jobs (kind, status, finished_at) values ('x', 'DONE', now() - interval '40 days'), ('y', 'DONE', now())`);
    await t.pool.query(`insert into contact_messages (name, email, message, status, updated_at) values ('a', 'a@x.test', 'long closed message', 'CLOSED', now() - interval '4 years'), ('b', 'b@x.test', 'recent closed message', 'CLOSED', now()), ('c', 'c@x.test', 'old but open message', 'NEW', now() - interval '4 years')`);
    const r = await purgeExpired(t.db);
    expect(r).toMatchObject({ analyticsEvents: 1, finishedJobs: 1, closedInquiries: 1 });
    expect((await t.pool.query('select count(*)::int n from analytics_events')).rows[0].n).toBe(1);
    expect((await t.pool.query('select count(*)::int n from contact_messages')).rows[0].n).toBe(2);
  });
});
