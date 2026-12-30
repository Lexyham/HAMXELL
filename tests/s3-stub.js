import http from 'node:http';
import crypto from 'node:crypto';

// An in-process S3 look-alike for tests. It checks SigV4 signatures itself (header and query-string forms) with code
// that is deliberately separate from the adapter, enforces S3's 5 MiB minimum part size, and honours Range,
// response-content-* overrides, multipart create/upload/complete/abort, and HEAD.
export const STUB_KEY = { accessKeyId: 'AKIDSTUBSTUBSTUB', secretAccessKey: 'stub/secret/KEY0123456789abcdefghijklmnop' };
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const h256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
const mac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

function expectedSignature({ method, pathname, params, headers, signedHeaders, payloadHash, amzDate, scope, secret }) {
  const [day, region, service] = scope.split('/');
  const query = [...params.entries()].filter(([k]) => k !== 'X-Amz-Signature').map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const path = pathname.split('/').map((p) => enc(decodeURIComponent(p))).join('/');
  const canonical = [method, path, query, signedHeaders.map((n) => `${n}:${String(headers[n] ?? '').trim()}\n`).join(''), signedHeaders.join(';'), payloadHash].join('\n');
  const toSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${h256(canonical)}`;
  const k = mac(mac(mac(mac(`AWS4${secret}`, day), region), service), 'aws4_request');
  return crypto.createHmac('sha256', k).update(toSign).digest('hex');
}

/** @returns {{ ok: true } | { ok: false, status: number, why: string }} */
function authenticate(req, url, body, now) {
  const headers = req.headers;
  if (url.searchParams.has('X-Amz-Signature')) {
    const p = url.searchParams;
    if (p.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256') return { ok: false, status: 400, why: 'algorithm' };
    const [ak, ...scopeParts] = String(p.get('X-Amz-Credential')).split('/');
    const scope = scopeParts.join('/');
    if (ak !== STUB_KEY.accessKeyId) return { ok: false, status: 403, why: 'access key' };
    const amz = p.get('X-Amz-Date'); const started = Date.parse(amz.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'));
    if (now() > started + Number(p.get('X-Amz-Expires')) * 1000) return { ok: false, status: 403, why: 'expired' };
    const signedHeaders = String(p.get('X-Amz-SignedHeaders')).split(';');
    const sig = expectedSignature({ method: req.method, pathname: url.pathname, params: p, headers, signedHeaders, payloadHash: 'UNSIGNED-PAYLOAD', amzDate: amz, scope, secret: STUB_KEY.secretAccessKey });
    return sig === p.get('X-Amz-Signature') ? { ok: true } : { ok: false, status: 403, why: 'signature mismatch' };
  }
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/([^,]+), SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(headers.authorization ?? '');
  if (!m) return { ok: false, status: 403, why: 'no auth' };
  if (m[1] !== STUB_KEY.accessKeyId) return { ok: false, status: 403, why: 'access key' };
  const declared = headers['x-amz-content-sha256'];
  if (declared !== crypto.createHash('sha256').update(body).digest('hex')) return { ok: false, status: 400, why: 'payload hash' };
  const sig = expectedSignature({ method: req.method, pathname: url.pathname, params: url.searchParams, headers, signedHeaders: m[3].split(';'), payloadHash: declared, amzDate: headers['x-amz-date'], scope: m[2], secret: STUB_KEY.secretAccessKey });
  return sig === m[4] ? { ok: true } : { ok: false, status: 403, why: 'signature mismatch' };
}

/**
 * @param {{ bucket?: string, now?: () => number, failFirst?: number }} [o]
 */
export function startS3Stub({ bucket = 'media', now = () => Date.now(), failFirst = 0 } = {}) {
  const objects = new Map(); const uploads = new Map(); const seen = [];
  const flags = { failComplete: false, failPart: 0, failFirst };
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://stub');
      const q = url.searchParams;
      const rec = { method: req.method, path: url.pathname, query: Object.fromEntries(q), presigned: q.has('X-Amz-Signature'), range: req.headers.range ?? null, bytes: body.length };
      seen.push(rec);
      const send = (status, headers = {}, payload) => { res.writeHead(status, headers); res.end(payload); };
      if (flags.failFirst > 0) { flags.failFirst--; return send(503); }
      const auth = authenticate(req, url, body, now);
      rec.auth = auth.ok ? 'ok' : auth.why;
      if (!auth.ok) return send(auth.status, { 'content-type': 'application/xml' }, `<Error><Code>AccessDenied</Code><Message>${auth.why}</Message></Error>`);
      if (!url.pathname.startsWith(`/${bucket}/`)) return send(404);
      const key = decodeURIComponent(url.pathname.slice(bucket.length + 2));
      const xml = (status, inner) => send(status, { 'content-type': 'application/xml' }, `<?xml version="1.0"?>${inner}`);

      if (req.method === 'POST' && q.has('uploads')) {
        const id = crypto.randomUUID(); uploads.set(id, { key, parts: new Map() });
        return xml(200, `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
      }
      if (req.method === 'PUT' && q.has('partNumber')) {
        const up = uploads.get(q.get('uploadId'));
        if (!up || up.key !== key) return xml(404, '<Error><Code>NoSuchUpload</Code></Error>');
        if (flags.failPart > 0) { flags.failPart--; return send(500); }
        const etag = `"${md5(body)}"`; up.parts.set(Number(q.get('partNumber')), { body, etag });
        return send(200, { etag });
      }
      if (req.method === 'POST' && q.has('uploadId')) {
        const up = uploads.get(q.get('uploadId'));
        if (!up || up.key !== key) return xml(404, '<Error><Code>NoSuchUpload</Code></Error>');
        if (flags.failComplete) return xml(200, '<Error><Code>InternalError</Code><Message>We encountered an internal error.</Message></Error>');
        const listed = [...String(body).matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]*)<\/ETag><\/Part>/g)].map((m) => ({ n: Number(m[1]), etag: m[2] }));
        if (!listed.length || listed.some((p, i) => i > 0 && p.n <= listed[i - 1].n)) return xml(400, '<Error><Code>InvalidPartOrder</Code></Error>');
        const parts = [];
        for (const [i, p] of listed.entries()) {
          const have = up.parts.get(p.n);
          if (!have || have.etag !== p.etag) return xml(400, '<Error><Code>InvalidPart</Code></Error>');
          if (i < listed.length - 1 && have.body.length < 5 * 1024 * 1024) return xml(400, '<Error><Code>EntityTooSmall</Code></Error>');
          parts.push(have.body);
        }
        objects.set(key, Buffer.concat(parts)); uploads.delete(q.get('uploadId'));
        return xml(200, `<CompleteMultipartUploadResult><Key>${key}</Key></CompleteMultipartUploadResult>`);
      }
      if (req.method === 'DELETE' && q.has('uploadId')) { uploads.delete(q.get('uploadId')); return send(204); }
      if (req.method === 'PUT') { objects.set(key, body); return send(200, { etag: `"${md5(body)}"` }); }
      if (req.method === 'DELETE') { objects.delete(key); return send(204); }
      if (req.method === 'HEAD' || req.method === 'GET') {
        const o = objects.get(key);
        if (!o) return req.method === 'HEAD' ? send(404) : xml(404, '<Error><Code>NoSuchKey</Code></Error>');
        const headers = { 'content-type': q.get('response-content-type') ?? 'application/octet-stream', etag: `"${md5(o)}"`, 'accept-ranges': 'bytes' };
        if (q.get('response-content-disposition')) headers['content-disposition'] = q.get('response-content-disposition');
        if (req.method === 'HEAD') return send(200, { ...headers, 'content-length': String(o.length) });
        const r = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
        if (r) { const a = Number(r[1]); const b = Math.min(Number(r[2]), o.length - 1); return send(206, { ...headers, 'content-range': `bytes ${a}-${b}/${o.length}` }, o.subarray(a, b + 1)); }
        return send(200, headers, o);
      }
      return send(405);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    objects, uploads, seen, flags, bucket,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  })));
}
