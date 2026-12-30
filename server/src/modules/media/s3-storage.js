import crypto from 'node:crypto';
import { notFound } from '../../core/errors.js';

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export const encodePath = (p) => p.split('/').map(rfc3986).join('/');

/**
 * @param {{ method: string, url: URL, headers?: Record<string, string>, payloadHash: string, accessKeyId: string, secretAccessKey: string, region: string, service?: string, now?: Date }} o
 * @returns {Record<string, string>} headers to send, including Authorization
 */
export function signRequest({ method, url, headers = {}, payloadHash, accessKeyId, secretAccessKey, region, service = 's3', now = new Date() }) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((n) => `${n}:${all[n]}\n`).join('');
  const query = [...url.searchParams.entries()].map(([k, v]) => [rfc3986(k), rfc3986(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonicalPath = url.pathname.split('/').map((seg) => rfc3986(decodeURIComponent(seg))).join('/');
  const canonical = [method, canonicalPath, query, canonicalHeaders, names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(toSign).digest('hex');
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

/**
 * SigV4 query-string signing (a "presigned URL"). Only the host header is signed and the payload is UNSIGNED-PAYLOAD,
 * so the holder of the URL can run exactly this method on exactly this object until it expires.
 * @param {{ method: string, url: URL, expiresSeconds: number, accessKeyId: string, secretAccessKey: string, region: string, service?: string, now?: Date, extraQuery?: Record<string, string> }} o
 * @returns {string} the full URL including X-Amz-Signature
 */
export function presignUrl({ method, url, expiresSeconds, accessKeyId, secretAccessKey, region, service = 's3', now = new Date(), extraQuery = {} }) {
  if (!Number.isInteger(expiresSeconds) || expiresSeconds < 1 || expiresSeconds > 604_800) throw new Error('expiresSeconds must be between 1 and 604800');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const out = new URL(url.toString());
  for (const [k, v] of Object.entries(extraQuery)) out.searchParams.set(k, v);
  out.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  out.searchParams.set('X-Amz-Credential', `${accessKeyId}/${scope}`);
  out.searchParams.set('X-Amz-Date', amzDate);
  out.searchParams.set('X-Amz-Expires', String(expiresSeconds));
  out.searchParams.set('X-Amz-SignedHeaders', 'host');
  const query = [...out.searchParams.entries()].map(([k, v]) => [rfc3986(k), rfc3986(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonicalPath = out.pathname.split('/').map((seg) => rfc3986(decodeURIComponent(seg))).join('/');
  const canonical = [method, canonicalPath, query, `host:${out.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(toSign).digest('hex');
  return `${out.origin}${out.pathname}?${query}&X-Amz-Signature=${signature}`;
}

export class StorageError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status) { super(message); this.name = 'StorageError'; this.status = status; }
}

/**
 * @param {{ endpoint: string, region: string, bucket: string, accessKeyId: string, secretAccessKey: string, pathStyle?: boolean, prefix?: string, fetchImpl?: typeof fetch, timeoutMs?: number, retries?: number, multipartThreshold?: number, partSize?: number }} o
 */
export const MIN_PART_SIZE = 5 * 1024 * 1024;
export const MAX_PARTS = 10_000;
const xmlText = (xml, tag) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1] ?? null;

export function createS3Storage({ endpoint, region, bucket, accessKeyId, secretAccessKey, pathStyle = true, prefix = '', fetchImpl = fetch, timeoutMs = 15_000, retries = 2, multipartThreshold = 16 * 1024 * 1024, partSize = 8 * 1024 * 1024 }) {
  const base = new URL(endpoint);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('S3 endpoint must use https');
  if (partSize < MIN_PART_SIZE) throw new Error('S3 part size must be at least 5 MiB');
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
  const keyUrl = (key, query = {}) => {
    if (!key || key.includes('..') || key.startsWith('/') || key.includes('\\') || key.includes('\0')) throw new Error('invalid storage key');
    const full = cleanPrefix ? `${cleanPrefix}/${key}` : key;
    const u = new URL(base.toString());
    if (pathStyle) u.pathname = `${base.pathname.replace(/\/$/, '')}/${rfc3986(bucket)}/${encodePath(full)}`;
    else { u.hostname = `${bucket}.${base.hostname}`; u.pathname = `${base.pathname.replace(/\/$/, '')}/${encodePath(full)}`; }
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, String(v));
    return u;
  };

  async function send(method, key, body, { query = {}, headers: extra = {} } = {}) {
    const url = keyUrl(key, query);
    const payload = body ?? Buffer.alloc(0);
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const headers = signRequest({ method, url, headers: extra, payloadHash: hex(payload), accessKeyId, secretAccessKey, region });
      if (body) headers['content-length'] = String(payload.length);
      try {
        const res = await fetchImpl(url, { method, headers, body: body ?? undefined, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        if (res.status >= 500 && attempt < retries) { last = new StorageError(`Object storage returned ${res.status}`, res.status); await new Promise((r) => setTimeout(r, 50 * 2 ** attempt)); continue; }
        return res;
      } catch (e) {
        last = new StorageError(`Object storage unreachable: ${e?.name === 'TimeoutError' ? 'timeout' : (e?.cause?.code ?? e?.message ?? 'network error')}`);
        if (attempt < retries) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
      }
    }
    throw last;
  }
  const refused = (what, res) => new StorageError(`Object storage refused ${what} (${res.status})`, res.status);

  const api = {
    /** Where browsers fetch presigned URLs from, for the Content-Security-Policy. */
    get origin() { return keyUrl('x').origin; },
    multipartThreshold,
    async put(key, buf) {
      const data = Buffer.from(buf);
      if (data.length > multipartThreshold) return api.putMultipart(key, data);
      const res = await send('PUT', key, data);
      if (!res.ok) throw refused('the write', res);
    },
    async get(key) {
      const res = await send('GET', key);
      if (res.status === 404) throw notFound('media file');
      if (!res.ok) throw refused('the read', res);
      return Buffer.from(await res.arrayBuffer());
    },
    /** Bytes start..end (inclusive). Used to sniff a large object without downloading it. */
    async getRange(key, start, end) {
      const res = await send('GET', key, undefined, { headers: { range: `bytes=${start}-${end}` } });
      if (res.status === 404) throw notFound('media file');
      if (res.status !== 206 && res.status !== 200) throw refused('the ranged read', res);
      const buf = Buffer.from(await res.arrayBuffer());
      return res.status === 200 ? buf.subarray(start, end + 1) : buf;
    },
    /** @returns {Promise<{ size: number, etag: string|null }|null>} null when the object does not exist */
    async head(key) {
      const res = await send('HEAD', key);
      if (res.status === 404) return null;
      if (!res.ok) throw refused('the stat', res);
      return { size: Number(res.headers.get('content-length')), etag: res.headers.get('etag') };
    },
    async remove(key) {
      const res = await send('DELETE', key);
      if (!res.ok && res.status !== 404) throw refused('the delete', res);
    },

    // ---- multipart ------------------------------------------------------------------------------------------
    async createMultipartUpload(key) {
      const res = await send('POST', key, undefined, { query: { uploads: '' } });
      if (!res.ok) throw refused('the multipart start', res);
      const id = xmlText(await res.text(), 'UploadId');
      if (!id) throw new StorageError('Object storage returned no upload id');
      return id;
    },
    async uploadPart(key, uploadId, partNumber, buf) {
      const res = await send('PUT', key, Buffer.from(buf), { query: { partNumber, uploadId } });
      if (!res.ok) throw refused(`part ${partNumber}`, res);
      const etag = res.headers.get('etag');
      if (!etag) throw new StorageError(`Object storage returned no ETag for part ${partNumber}`);
      return etag;
    },
    /** @param {{ partNumber: number, etag: string }[]} parts */
    async completeMultipartUpload(key, uploadId, parts) {
      if (!parts.length) throw new StorageError('No parts to complete');
      const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      const xml = `<CompleteMultipartUpload>${sorted.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${String(p.etag).replace(/[<>&]/g, '')}</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
      const res = await send('POST', key, Buffer.from(xml), { query: { uploadId }, headers: { 'content-type': 'application/xml' } });
      if (!res.ok) throw refused('the multipart completion', res);
      // S3 may answer 200 and put an error in the body.
      const text = await res.text();
      if (/<Error>/.test(text)) throw new StorageError(`Object storage failed the multipart completion (${xmlText(text, 'Code') ?? 'error'})`, 502);
    },
    async abortMultipartUpload(key, uploadId) {
      const res = await send('DELETE', key, undefined, { query: { uploadId } });
      if (!res.ok && res.status !== 404) throw refused('the multipart abort', res);
    },
    /** Server-side multipart for big buffers: bounded retries per part, and the upload is aborted on failure so no parts are left billing. */
    async putMultipart(key, buf, size = partSize) {
      const data = Buffer.from(buf);
      let sz = Math.max(size, MIN_PART_SIZE);
      if (Math.ceil(data.length / sz) > MAX_PARTS) sz = Math.ceil(data.length / MAX_PARTS);
      const uploadId = await api.createMultipartUpload(key);
      try {
        const parts = [];
        for (let n = 1, off = 0; off < data.length; n++, off += sz) parts.push({ partNumber: n, etag: await api.uploadPart(key, uploadId, n, data.subarray(off, off + sz)) });
        await api.completeMultipartUpload(key, uploadId, parts);
      } catch (e) {
        await api.abortMultipartUpload(key, uploadId).catch(() => {});
        throw e;
      }
    },

    // ---- presigned URLs -------------------------------------------------------------------------------------
    /** A time-limited GET link. `filename` forces a download name; `contentType` overrides the stored type. */
    /** @param {string} key @param {{ expiresSeconds?: number, filename?: string, contentType?: string, now?: Date }} [o] */
    presignGet(key, { expiresSeconds = 300, filename, contentType, now } = {}) {
      const extraQuery = {};
      if (filename) extraQuery['response-content-disposition'] = `attachment; filename*=UTF-8''${rfc3986(filename)}`;
      if (contentType) extraQuery['response-content-type'] = contentType;
      return presignUrl({ method: 'GET', url: keyUrl(key), expiresSeconds, accessKeyId, secretAccessKey, region, now, extraQuery });
    },
    /** A time-limited PUT link for one part of a browser-side multipart upload. */
    /** @param {string} key @param {string} uploadId @param {number} partNumber @param {{ expiresSeconds?: number, now?: Date }} [o] */
    presignUploadPart(key, uploadId, partNumber, { expiresSeconds = 3600, now } = {}) {
      return presignUrl({ method: 'PUT', url: keyUrl(key), expiresSeconds, accessKeyId, secretAccessKey, region, now, extraQuery: { partNumber: String(partNumber), uploadId } });
    },
  };
  return api;
}
