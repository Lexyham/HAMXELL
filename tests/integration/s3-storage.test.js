import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import { signRequest, createS3Storage, encodePath } from '../../server/src/modules/media/s3-storage.js';
import { loadConfig } from '../../server/src/config/index.js';
import { boot, client, OWNER, png } from '../helpers.js';

const KEY = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const EMPTY = crypto.createHash('sha256').update('').digest('hex');

describe('SigV4 signer', () => {
  it('matches the AWS documentation vector for a ranged GET', () => {
    const h = signRequest({ method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), headers: { Range: 'bytes=0-9' }, payloadHash: EMPTY, region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z'), ...KEY });
    expect(h.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
  it('matches the AWS documentation vector for a PUT with a body', () => {
    const body = 'Welcome to Amazon S3.';
    const h = signRequest({ method: 'PUT', url: new URL('https://examplebucket.s3.amazonaws.com/test$file.text'), headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, payloadHash: crypto.createHash('sha256').update(body).digest('hex'), region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z'), ...KEY });
    expect(h.authorization).toContain('Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
  });
  it('encodes keys per path segment', () => { expect(encodePath('a b/c+d/é!')).toBe('a%20b/c%2Bd/%C3%A9%21'); });
});

function fakeS3({ failFirst = 0, bucket = 'media' } = {}) {
  const objects = new Map(); const seen = []; let fails = failFirst;
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks); seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, sha: req.headers['x-amz-content-sha256'], bodyHash: crypto.createHash('sha256').update(body).digest('hex'), redirectProbe: false });
      if (fails > 0) { fails--; res.writeHead(503).end(); return; }
      if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256')) { res.writeHead(403).end(); return; }
      const key = decodeURIComponent(req.url.replace(`/${bucket}/`, ''));
      if (!req.url.startsWith(`/${bucket}/`)) { res.writeHead(404).end(); return; }
      if (req.method === 'PUT') { objects.set(key, body); res.writeHead(200).end(); return; }
      if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204).end(); return; }
      if (req.method === 'GET') { const o = objects.get(key); if (!o) { res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>'); return; } res.writeHead(200).end(o); return; }
      res.writeHead(405).end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ objects, seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)), server })));
}
const mk = (url, o = {}) => createS3Storage({ endpoint: url, region: 'auto', bucket: 'media', ...KEY, ...o });

describe('S3 storage adapter', () => {
  let s3; beforeAll(async () => { s3 = await fakeS3(); }); afterAll(() => s3.close());

  it('round-trips bytes, signs the real payload hash, and keeps keys under an optional prefix', async () => {
    const st = mk(s3.url, { prefix: 'prod/' }); const data = Buffer.from([0, 1, 2, 250, 255]);
    await st.put('public/ab cd+é.webp', data);
    expect([...s3.objects.keys()]).toContain('prod/public/ab cd+é.webp');
    expect(Buffer.compare(await st.get('public/ab cd+é.webp'), data)).toBe(0);
    const put = s3.seen.find((r) => r.method === 'PUT');
    expect(put.sha).toBe(put.bodyHash); expect(put.auth).toMatch(/Signature=[0-9a-f]{64}/);
  });
  it('maps a missing object to a 404 and deletes idempotently', async () => {
    const st = mk(s3.url);
    await expect(st.get('nope')).rejects.toMatchObject({ status: 404 });
    await st.put('gone', Buffer.from('x')); await st.remove('gone'); await st.remove('gone');
    await expect(st.get('gone')).rejects.toMatchObject({ status: 404 });
  });
  it('refuses unsafe keys and non-https remote endpoints', async () => {
    const st = mk(s3.url);
    for (const k of ['../x', '/abs', 'a\\b', '', 'a/../b']) await expect(st.get(k)).rejects.toThrow(/invalid storage key/);
    expect(() => createS3Storage({ endpoint: 'http://s3.example.com', region: 'r', bucket: 'b', ...KEY })).toThrow(/https/);
  });
  it('retries a transient 5xx, then succeeds; gives up with a clear error when it persists', async () => {
    const flaky = await fakeS3({ failFirst: 2 });
    try { const st = mk(flaky.url, { retries: 2 }); await st.put('k', Buffer.from('v')); expect(flaky.objects.get('k').toString()).toBe('v'); } finally { await flaky.close(); }
    const down = await fakeS3({ failFirst: 99 });
    try { await expect(mk(down.url, { retries: 1 }).put('k', Buffer.from('v'))).rejects.toThrow(/503/); } finally { await down.close(); }
  });
  it('reports an unreachable endpoint without leaking credentials', async () => {
    const st = mk('http://127.0.0.1:9', { retries: 0, timeoutMs: 500 });
    const err = await st.get('k').catch((e) => e);
    expect(err.name).toBe('StorageError'); expect(err.message).not.toContain(KEY.secretAccessKey);
  });
  it('does not follow redirects', async () => {
    const redir = http.createServer((_q, r) => { r.writeHead(302, { location: 'http://127.0.0.1:1/x' }).end(); });
    await new Promise((r) => redir.listen(0, '127.0.0.1', r));
    try { await expect(mk(`http://127.0.0.1:${redir.address().port}`, { retries: 0 }).get('k')).rejects.toThrow(); } finally { redir.close(); }
  });
  it('rejects a wrong access key at the server, not silently', async () => {
    const strict = http.createServer((_q, r) => r.writeHead(403).end()); await new Promise((r) => strict.listen(0, '127.0.0.1', r));
    try { await expect(mk(`http://127.0.0.1:${strict.address().port}`).put('k', Buffer.from('x'))).rejects.toMatchObject({ status: 403 }); } finally { strict.close(); }
  });
});

describe('config', () => {
  it('requires the S3 settings when the driver is s3, and defaults to local', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).STORAGE_DRIVER).toBe('local');
    expect(() => loadConfig({ NODE_ENV: 'test', STORAGE_DRIVER: 's3' })).toThrow(/S3_ENDPOINT, S3_BUCKET/);
    expect(loadConfig({ NODE_ENV: 'test', STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://x', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's' }).S3_PATH_STYLE).toBe('true');
  });
});

describe('the whole app on S3 storage', () => {
  let s3; let t;
  beforeAll(async () => { s3 = await fakeS3(); t = await boot(); });
  afterAll(async () => { await t.stop(); await s3.close(); });
  it('uploads, serves, generates variants and passes the health probe through the object store', async () => {
    const { createApp } = await import('../../server/src/app/createApp.js');
    await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password);
    const built = createApp({ config: t.config, db: t.db, pool: t.pool, cache: t.cache, storage: mk(s3.url), logger: { error() {}, warn() {}, log() {} } });
    const c = client(built.app); await c.login();
    const buf = await png(1200, 800);
    const up = await c.post('/api/admin/media?alt=x', buf, { raw: true, headers: { 'content-type': 'image/png' } });
    expect(up.status).toBe(201); const m = (await up.json()).data;
    expect(s3.objects.size).toBeGreaterThan(0);
    const made = await built.services.media.generateVariants(m.id);
    expect(made).toBeGreaterThan(0); expect([...s3.objects.keys()].some((k) => k.startsWith('variants/'))).toBe(true);
    const h = await c.get('/api/admin/health'); expect((await h.json()).data.storage).toEqual({ ok: true });
  });
});
