import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { boot, client, OWNER, projectBody } from '../helpers.js';
import { media } from '../../server/src/database/schema.js';

let t; let mp4; let dir;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hx-vid-'));
  const out = path.join(dir, 'clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=322x242:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out]);
  mp4 = await fs.readFile(out);
  t = await boot();
});
afterAll(async () => { await t.stop(); await fs.rm(dir, { recursive: true, force: true }); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const up = (c, buf, type = 'video/mp4') => c.post('/api/admin/media/video?alt=demo', buf, { raw: true, headers: { 'content-type': type } });
const ready = async (c, buf = mp4) => { const r = await up(c, buf); const m = (await r.json()).data; await t.services.jobs.drain(); return (await (await c.get(`/api/admin/media/${m.id}`)).json()).data; };
const mk = async (c, o = {}) => (await (await c.post('/api/admin/projects', projectBody(o))).json()).data;
const setStatus = async (c, p, publicationStatus) => (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus, expectedVersion: p.version })).json()).data;
const withVideo = (c, p, mediaId) => c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'Demo', blockType: 'video', data: { mediaId, caption: 'Walkthrough' } });

describe('video upload and processing (§17.3)', () => {
  it('accepts a video, processes it in the background and extracts a poster', async () => {
    const c = await admin(); const r = await up(c, mp4); expect(r.status).toBe(202);
    const queued = (await r.json()).data; expect(queued).toMatchObject({ kind: 'VIDEO', processingStatus: 'PROCESSING' });
    await t.services.jobs.drain();
    const m = (await (await c.get(`/api/admin/media/${queued.id}`)).json()).data;
    expect(m).toMatchObject({ processingStatus: 'READY', mimeType: 'video/mp4', width: 322, height: 242 });
    expect(m.durationMs).toBeGreaterThan(1500); expect(m.posterMediaId).toBeTruthy();
    const [row] = await t.db.select().from(media).where(eq(media.id, m.posterMediaId));
    expect(row.mimeType).toBe('image/webp');
    const keys = await fs.readdir(path.join(t.dir, 'video-src')).catch(() => []);
    expect(keys).toHaveLength(0);
  });

  it('returns the same record for identical bytes and requires an admin session', async () => {
    const c = await admin(); const a = (await (await up(c, mp4)).json()).data; const b = (await (await up(c, mp4)).json()).data;
    expect(b.id).toBe(a.id);
    expect((await up(client(t.app), mp4)).status).toBe(401);
  });

  it('rejects files that are not videos by signature, and empty bodies', async () => {
    const c = await admin();
    expect((await up(c, Buffer.from('<html>not a video</html> padding padding'))).status).toBe(415);
    expect((await up(c, Buffer.alloc(0))).status).toBe(413);
  });

  it('marks a file with a video signature but no real video as failed, without retrying', async () => {
    const c = await admin();
    const fake = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, 7)]);
    const m = (await (await up(c, fake)).json()).data; await t.services.jobs.drain();
    const s = (await (await c.get(`/api/admin/media/${m.id}`)).json()).data;
    expect(s.processingStatus).toBe('FAILED'); expect(s.failureReason).toMatch(/could not be read/);
    expect((await t.services.jobs.counts()).DEAD ?? 0).toBe(0);
    expect((await withVideo(c, await mk(c), m.id)).status).toBe(422);
  });

  it('refuses to put a video that is still processing into a block', async () => {
    const c = await admin(); const m = (await (await up(c, mp4)).json()).data;
    const res = await withVideo(c, await mk(c), m.id);
    expect(res.status).toBe(422); expect((await res.json()).error.message).toMatch(/still processing/);
  });

  it('serves a published video with byte ranges, and the poster, but nothing while the project is a draft', async () => {
    const c = await admin(); const m = await ready(c); let p = await mk(c);
    expect((await withVideo(c, p, m.id)).status).toBe(201);
    expect((await t.app.request(`/media/${m.id}`)).status).toBe(404);
    p = await setStatus(c, p, 'PUBLISHED');
    const full = await t.app.request(`/media/${m.id}`);
    expect(full.status).toBe(200); expect(full.headers.get('content-type')).toBe('video/mp4'); expect(full.headers.get('accept-ranges')).toBe('bytes');
    const total = (await full.arrayBuffer()).byteLength; expect(total).toBe(m.byteSize);
    const part = await t.app.request(`/media/${m.id}`, { headers: { range: 'bytes=0-99' } });
    expect(part.status).toBe(206); expect(part.headers.get('content-range')).toBe(`bytes 0-99/${total}`); expect((await part.arrayBuffer()).byteLength).toBe(100);
    const tail = await t.app.request(`/media/${m.id}`, { headers: { range: 'bytes=-10' } });
    expect(tail.status).toBe(206); expect((await tail.arrayBuffer()).byteLength).toBe(10);
    expect((await t.app.request(`/media/${m.id}`, { headers: { range: `bytes=${total + 5}-` } })).status).toBe(416);
    const poster = await t.app.request(`/media/${m.posterMediaId}`); expect(poster.status).toBe(200); expect(poster.headers.get('content-type')).toBe('image/webp');
    const page = (await (await t.app.request(`/api/v1/projects/${p.slug}`)).json()).data;
    const block = page.sections.find((s) => s.blockType === 'video');
    expect(block.data).toMatchObject({ mediaId: m.id, posterMediaId: m.posterMediaId });
  });

  it('keeps a video of a restricted project away from visitors without a grant', async () => {
    const c = await admin(); const m = await ready(c); let p = await mk(c);
    await withVideo(c, p, m.id); await setStatus(c, p, 'RESTRICTED');
    const res = await t.app.request(`/media/${m.id}`);
    expect(res.status).toBe(404);
    expect((await t.app.request(`/media/${m.posterMediaId}`)).status).toBe(404);
  });

  it('keeps the video and its poster through the orphan sweep while a block uses them, and removes both once it does not', async () => {
    const c = await admin(); const m = await ready(c); const p = await mk(c);
    const sec = (await (await withVideo(c, p, m.id)).json()).data;
    const DAY = 86_400_000;
    await t.pool.query(`update media set created_at = now() - interval '30 days'`);
    expect(await t.services.media.sweepOrphans({ now: new Date(Date.now() + 8 * DAY) })).toMatchObject({ marked: 0, purged: 0 });
    expect((await c.call('DELETE', `/api/admin/projects/${p.id}/sections/${sec.id}`)).status).toBeLessThan(300);
    await t.services.media.sweepOrphans({ now: new Date() });
    const r = await t.services.media.sweepOrphans({ now: new Date(Date.now() + 8 * DAY) });
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect((await t.db.select().from(media))).toHaveLength(1);
    await t.services.media.sweepOrphans({ now: new Date(Date.now() + 9 * DAY) });
    expect((await t.db.select().from(media))).toHaveLength(1);
    await t.services.media.sweepOrphans({ now: new Date(Date.now() + 17 * DAY) });
    expect((await t.db.select().from(media))).toHaveLength(0);
    expect(await fs.readdir(path.join(t.dir, 'public')).catch(() => [])).toHaveLength(0);
  });

  it('still accepts the older link-only video block', async () => {
    const c = await admin(); const p = await mk(c);
    const ok = await c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'Link', blockType: 'video', data: { url: 'https://example.com/v', caption: '' } });
    expect(ok.status).toBe(201);
    const both = await c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'Both', blockType: 'video', data: { url: 'https://example.com/v', mediaId: '11111111-1111-4111-8111-111111111111' } });
    expect(both.status).toBe(422);
  });
});

describe('when ffmpeg is not installed', () => {
  it('says so instead of accepting a video it cannot process', async () => {
    const x = await boot({ FFMPEG_PATH: '/nonexistent/ffmpeg' });
    try {
      await x.reset(); await x.services.auth.createOwner(OWNER.email, OWNER.password);
      const c = client(x.app); await c.login();
      const r = await up(c, mp4); expect(r.status).toBe(501); expect((await r.json()).error.code).toBe('VIDEO_UNAVAILABLE');
    } finally { await x.stop(); }
  });
});
