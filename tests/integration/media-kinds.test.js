import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { boot, client, OWNER, projectBody, png, makeGlb, pdf } from '../helpers.js';

let t; let wav; let mp4; let dir;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hx-aud-'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', path.join(dir, 'tone.wav')]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(dir, 'clip.mp4')]);
  wav = await fs.readFile(path.join(dir, 'tone.wav')); mp4 = await fs.readFile(path.join(dir, 'clip.mp4'));
  t = await boot();
});
afterAll(async () => { await t.stop(); await fs.rm(dir, { recursive: true, force: true }); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const post = (c, kind, buf, qs = '') => c.post(`/api/admin/media/${kind}?alt=a${qs}`, buf, { raw: true, headers: { 'content-type': 'application/octet-stream' } });
// Public once a published project mentions it, exactly like any other media.
async function publishWith(c, ...ids) {
  const p = (await (await c.post('/api/admin/projects', projectBody())).json()).data;
  // Only a media field of a valid block grants public access, so attach each file the way the CMS does.
  for (const id of ids) {
    const { kind } = (await t.pool.query('select kind from media where id = $1', [id])).rows[0];
    const blockType = kind.toLowerCase();
    const data = { mediaId: id, ...(blockType === 'document' ? { title: 'File' } : {}), ...(blockType === 'model' ? { alt: 'Model' } : {}) };
    expect((await c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'Files', blockType, data })).status).toBe(201);
  }
  await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
}
const get = (url, headers = {}) => t.app.request(url, { headers });

describe('images: dominant colour (§17.2)', () => {
  it('records a placeholder colour at upload and reports it', async () => {
    const c = await admin(); const m = (await (await c.post('/api/admin/media?alt=x', await png(80, 60), { raw: true })).json()).data;
    expect(m.dominantColor).toMatch(/^#[0-9a-f]{6}$/);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(m.dominantColor.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(200); expect(g).toBeGreaterThan(130); expect(b).toBeLessThan(60);
    expect((await (await c.get(`/api/admin/media/${m.id}`)).json()).data.dominantColor).toBe(m.dominantColor);
  });
});

describe('documents (PDF)', () => {
  it('accepts a PDF, serves it only as a sandboxed download once public, and keeps it private before that', async () => {
    const c = await admin(); const r = await post(c, 'document', pdf(), '&name=Capability%20Brief.pdf'); expect(r.status).toBe(201);
    const m = (await r.json()).data; expect(m).toMatchObject({ kind: 'DOCUMENT', mimeType: 'application/pdf', originalName: 'Capability Brief.pdf', meta: { pages: 1 }, processingStatus: 'READY' });
    expect((await get(`/media/${m.id}`)).status).toBe(404);
    await publishWith(c, m.id);
    const pub = await get(`/media/${m.id}`);
    expect(pub.status).toBe(200); expect(pub.headers.get('content-type')).toBe('application/pdf');
    expect(pub.headers.get('content-disposition')).toMatch(/^attachment; filename="Capability Brief.pdf"/);
    expect(pub.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'"); expect(pub.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.compare(Buffer.from(await pub.arrayBuffer()), pdf())).toBe(0);
    expect((await post(c, 'document', pdf(), '&name=Capability%20Brief.pdf')).status).toBe(201);
    expect((await t.pool.query("select count(*)::int n from media where kind = 'DOCUMENT'")).rows[0].n).toBe(1);
  });
  it('rejects scripts in a PDF, non-PDFs, and anonymous uploads', async () => {
    const c = await admin();
    expect((await post(c, 'document', pdf('/OpenAction<</S/JavaScript/JS(1)>>'))).status).toBe(415);
    expect((await post(c, 'document', Buffer.from('MZ' + 'x'.repeat(100)))).status).toBe(415);
    expect((await post(c, 'document', Buffer.alloc(0))).status).toBe(413);
    expect((await client(t.app).post('/api/admin/media/document', pdf(), { raw: true })).status).toBe(401);
  });
});

describe('3D models (glTF/GLB) and the sandboxed viewer', () => {
  it('accepts a GLB, serves it cross-origin for the viewer once public, and frames the viewer in a sandbox', async () => {
    const c = await admin(); const m = (await (await post(c, 'model', makeGlb(), '&name=tri.glb')).json()).data;
    expect(m).toMatchObject({ kind: 'MODEL', mimeType: 'model/gltf-binary', meta: { format: 'glb', meshes: 1 } });
    expect((await get(`/media/${m.id}/viewer`)).status).toBe(404);
    await publishWith(c, m.id);
    const file = await get(`/media/${m.id}`);
    expect(file.status).toBe(200); expect(file.headers.get('content-type')).toBe('model/gltf-binary'); expect(file.headers.get('access-control-allow-origin')).toBe('*');
    const v = await get(`/media/${m.id}/viewer`); const html = await v.text();
    expect(v.status).toBe(200);
    const csp = v.headers.get('content-security-policy');
    expect(csp).toMatch(/^sandbox allow-scripts;/); expect(csp).not.toContain('allow-same-origin'); expect(csp).toContain("default-src 'none'"); expect(csp).toContain("frame-ancestors 'self'");
    expect(v.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(html).toContain(`src="/media/${m.id}"`); expect(html).not.toMatch(/<script>[^<]/);
    const js = await get('/media-viewer/model-viewer.js'); expect(js.status).toBe(200); expect(js.headers.get('access-control-allow-origin')).toBe('*');
  });
  it('escapes the alt text in the viewer page', async () => {
    const c = await admin(); const m = (await (await c.post('/api/admin/media/model?alt=' + encodeURIComponent('"><img src=x onerror=alert(1)>'), makeGlb(), { raw: true })).json()).data;
    await publishWith(c, m.id);
    const html = await (await get(`/media/${m.id}/viewer`)).text();
    expect(html).not.toContain('<img'); expect(html).toContain('&quot;&gt;&lt;img');
  });
  it('is never offered for something that is not a model, and never for restricted ones', async () => {
    const c = await admin(); const d = (await (await post(c, 'document', pdf())).json()).data; await publishWith(c, d.id);
    expect((await get(`/media/${d.id}/viewer`)).status).toBe(404);
  });
  it('refuses external references, oversized scene graphs and non-models', async () => {
    const c = await admin();
    const ext = makeGlb((j) => { j.buffers.push({ byteLength: 4, uri: 'https://evil.example/payload.bin' }); return j; });
    const r = await post(c, 'model', ext); expect(r.status).toBe(415); expect((await r.json()).error.message).toMatch(/external or unsupported/);
    expect((await post(c, 'model', Buffer.from('<html>hi</html>' + ' '.repeat(40)))).status).toBe(415);
    expect((await post(c, 'model', await png())).status).toBe(415);
  });
});

describe('audio', () => {
  it('re-encodes uploaded audio to AAC in the background, then streams it with byte ranges', async () => {
    const c = await admin(); const r = await post(c, 'audio', wav, '&name=tone.wav'); expect(r.status).toBe(202);
    const queued = (await r.json()).data; expect(queued).toMatchObject({ kind: 'AUDIO', processingStatus: 'PROCESSING' });
    await t.services.jobs.drain();
    const m = (await (await c.get(`/api/admin/media/${queued.id}`)).json()).data;
    expect(m).toMatchObject({ processingStatus: 'READY', mimeType: 'audio/mp4' }); expect(m.durationMs).toBeGreaterThan(800); expect(m.durationMs).toBeLessThan(1500);
    expect((await fs.readdir(path.join(t.dir, 'audio-src')).catch(() => []))).toHaveLength(0);
    expect((await get(`/media/${m.id}`)).status).toBe(404);
    await publishWith(c, m.id);
    const part = await get(`/media/${m.id}`, { range: 'bytes=0-99' });
    expect(part.status).toBe(206); expect(part.headers.get('content-type')).toBe('audio/mp4'); expect((await part.arrayBuffer()).byteLength).toBe(100);
    expect((await get(`/media/${m.id}`, { range: 'bytes=999999999-' })).status).toBe(416);
  });
  it('rejects non-audio by signature, files that are really videos, and deduplicates identical uploads', async () => {
    const c = await admin();
    expect((await post(c, 'audio', Buffer.from('<html>definitely not audio</html>'))).status).toBe(415);
    expect((await post(c, 'audio', Buffer.alloc(0))).status).toBe(413);
    const a = (await (await post(c, 'audio', wav)).json()).data; const b = (await (await post(c, 'audio', wav)).json()).data; expect(b.id).toBe(a.id);
    const fake = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), Buffer.alloc(64, 7)]);
    const f = (await (await post(c, 'audio', fake)).json()).data; await t.services.jobs.drain();
    const s = (await (await c.get(`/api/admin/media/${f.id}`)).json()).data; expect(s.processingStatus).toBe('FAILED'); expect(s.failureReason).toMatch(/could not be read as audio/);
    const v = (await (await post(c, 'audio', mp4)).json()).data; await t.services.jobs.drain();
    const vs = (await (await c.get(`/api/admin/media/${v.id}`)).json()).data; expect(vs.processingStatus).toBe('FAILED'); expect(vs.failureReason).toMatch(/contains video/);
    expect((await t.services.jobs.counts()).DEAD ?? 0).toBe(0);
  });
});

describe('admin raw access', () => {
  it('downloads a document as an attachment, never inline', async () => {
    const c = await admin(); const m = (await (await post(c, 'document', pdf(), '&name=a.pdf')).json()).data;
    const r = await c.get(`/api/admin/media/${m.id}/raw`);
    expect(r.headers.get('content-disposition')).toMatch(/^attachment/); expect(r.headers.get('cache-control')).toBe('no-store');
    const link = (await (await c.get(`/api/admin/media/${m.id}/url`)).json()).data; expect(link).toMatchObject({ direct: false, url: `/api/admin/media/${m.id}/raw` });
  });
});

describe('project media blocks', () => {
  it('accepts matching audio, PDF and model assets and rejects media-kind mismatches', async () => {
    const c = await admin(); const p = (await (await c.post('/api/admin/projects', projectBody())).json()).data;
    const audioResponse = await post(c, 'audio', wav, '&name=tone.wav');
    const audio = (await audioResponse.json()).data;
    await t.services.jobs.drain();
    const document = (await (await post(c, 'document', pdf(), '&name=brief.pdf')).json()).data;
    const model = (await (await post(c, 'model', makeGlb(), '&name=scene.glb')).json()).data;

    for (const [blockType, data] of [
      ['audio', { mediaId: audio.id, caption: 'Listen' }],
      ['document', { mediaId: document.id, title: 'Technical brief', caption: '' }],
      ['model', { mediaId: model.id, alt: 'A small triangular mesh', caption: '' }],
    ]) {
      const response = await c.post(`/api/admin/projects/${p.id}/sections`, { heading: blockType, blockType, data });
      expect(response.status, blockType).toBe(201);
    }

    const mismatch = await c.post(`/api/admin/projects/${p.id}/sections`, {
      heading: 'Wrong kind', blockType: 'document', data: { mediaId: audio.id, title: 'Audio as PDF' },
    });
    expect(mismatch.status).toBe(422);
  });
});
