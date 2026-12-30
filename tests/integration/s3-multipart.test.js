import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { presignUrl, createS3Storage, StorageError } from '../../server/src/modules/media/s3-storage.js';
import { createApp } from '../../server/src/app/createApp.js';
import { loadConfig } from '../../server/src/config/index.js';
import { media, mediaUploads } from '../../server/src/database/schema.js';
import { startS3Stub, STUB_KEY } from '../s3-stub.js';
import { boot, client, OWNER, ORIGIN, projectBody, png, makeGlb, pdf, silent } from '../helpers.js';

const MiB = 1024 * 1024;
const mk = (stub, o = {}) => createS3Storage({ endpoint: stub.url, region: 'auto', bucket: stub.bucket, ...STUB_KEY, retries: 0, ...o });

describe('presigned URLs (SigV4 query form)', () => {
  it('matches the AWS documentation vector', () => {
    const url = presignUrl({ method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), expiresSeconds: 86400, accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z') });
    expect(url).toContain('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });
  it('refuses lifetimes outside 1 second to 7 days', () => {
    const o = { method: 'GET', url: new URL('https://b.s3.amazonaws.com/k'), accessKeyId: 'a', secretAccessKey: 's', region: 'r' };
    expect(() => presignUrl({ ...o, expiresSeconds: 0 })).toThrow(/between 1 and 604800/);
    expect(() => presignUrl({ ...o, expiresSeconds: 604801 })).toThrow(/between 1 and 604800/);
  });
});

describe('S3 adapter against the stub', () => {
  let stub; let clock = Date.now();
  beforeAll(async () => { stub = await startS3Stub({ now: () => clock }); });
  afterAll(() => stub.close());
  beforeEach(() => { stub.seen.length = 0; stub.flags.failComplete = false; stub.flags.failPart = 0; clock = Date.now(); });

  it('uploads a large buffer as a signed multipart upload and reassembles it byte for byte', async () => {
    const st = mk(stub, { multipartThreshold: 6 * MiB, partSize: 5 * MiB });
    const data = crypto.randomBytes(11 * MiB);
    await st.put('big/file.bin', data);
    expect(Buffer.compare(stub.objects.get('big/file.bin'), data)).toBe(0);
    const puts = stub.seen.filter((r) => r.query.partNumber);
    expect(puts.map((r) => r.bytes)).toEqual([5 * MiB, 5 * MiB, 1 * MiB]);
    expect(stub.seen.filter((r) => r.method === 'POST')).toHaveLength(2);
    expect(stub.seen.every((r) => r.auth === 'ok')).toBe(true);
    expect(stub.uploads.size).toBe(0);
  });
  it('keeps a small buffer on the single-PUT path', async () => {
    await mk(stub, { multipartThreshold: 6 * MiB }).put('small', Buffer.from('x'));
    expect(stub.seen.map((r) => r.method)).toEqual(['PUT']);
  });
  it('aborts the multipart upload when a part fails, leaving nothing behind', async () => {
    stub.flags.failPart = 5;
    await expect(mk(stub, { multipartThreshold: 6 * MiB, partSize: 5 * MiB }).put('doomed', crypto.randomBytes(7 * MiB))).rejects.toMatchObject({ status: 500 });
    expect(stub.seen.some((r) => r.method === 'DELETE' && r.query.uploadId !== undefined)).toBe(true);
    expect(stub.uploads.size).toBe(0); expect(stub.objects.has('doomed')).toBe(false);
  });
  it('treats an error hidden inside a 200 completion response as a failure', async () => {
    stub.flags.failComplete = true;
    const err = await mk(stub, { multipartThreshold: 6 * MiB, partSize: 5 * MiB }).put('liar', crypto.randomBytes(7 * MiB)).catch((e) => e);
    expect(err).toBeInstanceOf(StorageError); expect(err.message).toMatch(/InternalError/);
    expect(stub.objects.has('liar')).toBe(false); expect(stub.uploads.size).toBe(0);
  });
  it('stats and range-reads objects without downloading them', async () => {
    const st = mk(stub); await st.put('r.bin', Buffer.from('0123456789'));
    expect(await st.head('r.bin')).toMatchObject({ size: 10 }); expect(await st.head('nope')).toBeNull();
    expect((await st.getRange('r.bin', 2, 5)).toString()).toBe('2345');
    expect(stub.seen.at(-1)).toMatchObject({ method: 'GET', range: 'bytes=2-5' });
  });
  it('presigns a GET that works without credentials and honours filename and type overrides', async () => {
    const st = mk(stub); await st.put('p/doc.pdf', Buffer.from('%PDF-bytes'));
    const url = st.presignGet('p/doc.pdf', { expiresSeconds: 300, filename: 'My Doc.pdf', contentType: 'application/pdf' });
    const r = await fetch(url);
    expect(r.status).toBe(200); expect(await r.text()).toBe('%PDF-bytes');
    expect(r.headers.get('content-disposition')).toContain("filename*=UTF-8''My%20Doc.pdf"); expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(stub.seen.at(-1)).toMatchObject({ presigned: true, auth: 'ok' });
  });
  it('rejects a presigned URL that is tampered with, for another object, or past its expiry', async () => {
    const st = mk(stub); await st.put('a/one', Buffer.from('1')); await st.put('a/two', Buffer.from('2'));
    const url = st.presignGet('a/one', { expiresSeconds: 60 });
    expect((await fetch(url.replace('/a/one', '/a/two'))).status).toBe(403);
    expect((await fetch(url.replace('X-Amz-Expires=60', 'X-Amz-Expires=99999'))).status).toBe(403);
    expect((await fetch(`${url}&response-content-type=text/html`)).status).toBe(403);
    expect((await fetch(url, { method: 'DELETE' })).status).toBe(403);
    clock += 61_000;
    expect((await fetch(url)).status).toBe(403);
  });
  it('presigns a part upload usable by a browser, bound to one upload id and part number', async () => {
    const st = mk(stub); const id = await st.createMultipartUpload('direct/x'); const body = crypto.randomBytes(1024);
    const url = st.presignUploadPart('direct/x', id, 1, { expiresSeconds: 600 });
    const put = await fetch(url, { method: 'PUT', body }); expect(put.status).toBe(200);
    expect((await fetch(url.replace('partNumber=1', 'partNumber=2'), { method: 'PUT', body })).status).toBe(403);
    await st.completeMultipartUpload('direct/x', id, [{ partNumber: 1, etag: put.headers.get('etag') }]);
    expect(Buffer.compare(stub.objects.get('direct/x'), body)).toBe(0);
  });
});

describe('the app on S3: direct uploads and presigned delivery', () => {
  let stub; let t; let built; let clock = Date.now();
  beforeAll(async () => {
    stub = await startS3Stub({ now: () => clock }); t = await boot();
  });
  afterAll(async () => { await t.stop(); await stub.close(); });
  beforeEach(async () => {
    await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); await t.pool.query('truncate restricted_grants');
    stub.objects.clear(); stub.uploads.clear(); stub.seen.length = 0; stub.flags.failComplete = false; clock = Date.now();
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: t.DATABASE_URL, PUBLIC_ORIGIN: ORIGIN, STORAGE_DRIVER: 's3', S3_ENDPOINT: stub.url, S3_BUCKET: stub.bucket, S3_ACCESS_KEY_ID: STUB_KEY.accessKeyId, S3_SECRET_ACCESS_KEY: STUB_KEY.secretAccessKey, S3_MULTIPART_PART_MB: '5', MEDIA_PRESIGN_REDIRECT: 'true', MEDIA_PRESIGN_SECONDS: '300', MAX_DOCUMENT_BYTES: String(14 * MiB) });
    built = createApp({ config, db: t.db, pool: t.pool, cache: t.cache, storage: mk(stub, { retries: 1 }), logger: silent });
  });
  const admin = async () => { const c = client(built.app); await c.login(); return c; };
  const putParts = async (start, bytes) => {
    const out = [];
    for (const p of start.parts) { const from = (p.partNumber - 1) * start.partSize; const r = await fetch(p.url, { method: 'PUT', body: bytes.subarray(from, from + start.partSize) }); expect(r.status).toBe(200); out.push({ partNumber: p.partNumber, etag: r.headers.get('etag') }); }
    return out;
  };
  const begin = async (c, kind, filename, size) => (await c.post('/api/admin/media/uploads', { kind, filename, size })).json();

  it('uploads an 11 MiB PDF straight to storage in three parts, then validates and registers it', async () => {
    const c = await admin(); const bytes = Buffer.concat([pdf().subarray(0, -7), Buffer.from(`%${'a'.repeat(11 * MiB)}\n`), Buffer.from('%%EOF\n')]);
    const start = (await begin(c, 'DOCUMENT', 'Big Spec.pdf', bytes.length)).data;
    expect(start.partCount).toBe(3); expect(start.parts[0].url).toMatch(/X-Amz-Signature=/);
    const done = await c.post(`/api/admin/media/uploads/${start.id}/complete`, { parts: await putParts(start, bytes) });
    expect(done.status).toBe(201); const m = (await done.json()).data;
    expect(m).toMatchObject({ kind: 'DOCUMENT', mimeType: 'application/pdf', originalName: 'Big Spec.pdf', byteSize: bytes.length });
    expect([...stub.objects.keys()].some((k) => k.startsWith('staging/'))).toBe(false);
    expect([...stub.objects.keys()]).toContain(`public/document-${crypto.createHash('sha256').update(bytes).digest('hex')}.pdf`);
    const [u] = await t.db.select().from(mediaUploads).where(eq(mediaUploads.id, start.id)); expect(u).toMatchObject({ status: 'COMPLETED', mediaId: m.id });
  });
  it('registers a 3D model uploaded directly, and refuses to finish twice', async () => {
    const c = await admin(); const glb = makeGlb();
    const start = (await begin(c, 'MODEL', 'tri.glb', glb.length)).data;
    const parts = await putParts(start, glb);
    expect((await c.post(`/api/admin/media/uploads/${start.id}/complete`, { parts })).status).toBe(201);
    expect((await c.post(`/api/admin/media/uploads/${start.id}/complete`, { parts })).status).toBe(409);
  });
  it('validates the bytes after the fact: a wrong size or a file that is not what it claims is refused and cleaned up', async () => {
    const c = await admin();
    const liar = (await begin(c, 'MODEL', 'x.glb', 40)).data;
    const parts = await putParts(liar, Buffer.from('<script>alert("not a model at all")</script>'));
    const r = await c.post(`/api/admin/media/uploads/${liar.id}/complete`, { parts });
    expect(r.status).toBe(422); expect((await r.json()).error.code).toBe('UPLOAD_SIZE_MISMATCH');
    const junk = Buffer.from('<script>alert("not a model at all")</script>');
    const bad = (await begin(c, 'MODEL', 'x.glb', junk.length)).data;
    expect((await c.post(`/api/admin/media/uploads/${bad.id}/complete`, { parts: await putParts(bad, junk) })).status).toBe(415);
    expect([...stub.objects.keys()].filter((k) => k.startsWith('staging/'))).toEqual([]);
    expect(await t.db.select().from(media)).toHaveLength(0);
    expect((await t.db.select().from(mediaUploads)).map((u) => u.status).sort()).toEqual(['FAILED', 'FAILED']);
  });
  it('enforces per-kind size caps and the part list before anything reaches storage', async () => {
    const c = await admin();
    expect((await c.post('/api/admin/media/uploads', { kind: 'DOCUMENT', filename: 'a.pdf', size: 15 * MiB })).status).toBe(413);
    expect((await c.post('/api/admin/media/uploads', { kind: 'EXE', filename: 'a', size: 5 })).status).toBe(422);
    const start = (await begin(c, 'DOCUMENT', 'a.pdf', pdf().length)).data;
    expect((await c.post(`/api/admin/media/uploads/${start.id}/complete`, { parts: [{ partNumber: 2, etag: '"x"' }] })).status).toBe(422);
    expect((await client(built.app).post('/api/admin/media/uploads', { kind: 'DOCUMENT', filename: 'a.pdf', size: 5 })).status).toBe(401);
  });
  it('aborts on request and expires stale uploads so no parts stay behind', async () => {
    const c = await admin();
    const a = (await begin(c, 'DOCUMENT', 'a.pdf', 100)).data; const b = (await begin(c, 'DOCUMENT', 'b.pdf', 100)).data;
    expect(stub.uploads.size).toBe(2);
    expect((await c.del(`/api/admin/media/uploads/${a.id}`)).status).toBe(200); expect(stub.uploads.size).toBe(1);
    expect(await built.services.media.expireUploads({ now: new Date(Date.now() + 7 * 3600_000) })).toEqual({ expired: 1 });
    expect(stub.uploads.size).toBe(0);
    expect((await t.db.select().from(mediaUploads).where(eq(mediaUploads.id, b.id)))[0].status).toBe('EXPIRED');
    expect((await c.post(`/api/admin/media/uploads/${b.id}/complete`, { parts: [{ partNumber: 1, etag: '"x"' }] })).status).toBe(409);
  });
  it('is unavailable with the local driver', async () => {
    const c = client(t.app); await c.login();
    const r = await c.post('/api/admin/media/uploads', { kind: 'DOCUMENT', filename: 'a.pdf', size: 10 });
    expect(r.status).toBe(501); expect((await r.json()).error.code).toBe('DIRECT_UPLOAD_UNAVAILABLE');
  });
  it('gives the owner a short-lived direct link to any stored file', async () => {
    const c = await admin(); const m = (await (await c.post('/api/admin/media/document?name=Brief.pdf', pdf(), { raw: true, headers: { 'content-type': 'application/pdf' } })).json()).data;
    const link = (await (await c.get(`/api/admin/media/${m.id}/url`)).json()).data;
    expect(link).toMatchObject({ direct: true, expiresInSeconds: 300 });
    const r = await fetch(link.url); expect(r.status).toBe(200); expect(r.headers.get('content-disposition')).toContain('Brief.pdf'); expect(Buffer.compare(Buffer.from(await r.arrayBuffer()), pdf())).toBe(0);
  });

  it('restricted media: no grant means 404; a verified grant means a 5-minute storage link, never a cacheable one', async () => {
    const c = await admin();
    const cover = (await (await c.post('/api/admin/media?alt=cover', await png(64, 48), { raw: true })).json()).data.id;
    const p = (await (await c.post('/api/admin/projects', projectBody({ slug: 'forge', name: 'Forge', coverMediaId: cover }))).json()).data;
    await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'RESTRICTED', expectedVersion: p.version });
    expect((await built.app.request(`/media/${cover}`)).status).toBe(404);
    const g = await built.app.request('/api/v1/restricted/access', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ responsibility: true, risksRead: true, ageDeclaration: true }) });
    const cookie = g.headers.get('set-cookie').split(';')[0];
    const r = await built.app.request(`/media/${cover}`, { headers: { cookie }, redirect: 'manual' });
    expect(r.status).toBe(302); expect(r.headers.get('cache-control')).toBe('private, no-store');
    const loc = new URL(r.headers.get('location')); expect(loc.origin).toBe(stub.url); expect(loc.searchParams.get('X-Amz-Expires')).toBe('300');
    const file = await fetch(loc); expect(file.status).toBe(200); expect((await file.arrayBuffer()).byteLength).toBeGreaterThan(50);
    clock += 301_000; expect((await fetch(loc)).status).toBe(403);
    // the storage origin is allowed in the policy only because redirects are on
    const csp = (await built.app.request('/api/v1/health')).headers.get('content-security-policy');
    expect(csp).toContain(`img-src 'self' data: ${stub.url}`);
  });
});
