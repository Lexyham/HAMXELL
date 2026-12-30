import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

export class SsrfError extends Error {
  constructor(code, message) { super(message); this.name = 'SsrfError'; this.code = code; }
}

const v4Int = (ip) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0);
const V4_BLOCKS = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([ip, bits]) => ({ base: v4Int(ip), mask: (~0 << (32 - Number(bits))) >>> 0 }));
const blockedV4 = (ip) => { const n = v4Int(ip); return V4_BLOCKS.some((b) => ((n & b.mask) >>> 0) === b.base); };

function parseV6(input) {
  let ip = input.split('%')[0].toLowerCase();
  if (ip.includes('.')) {
    const i = ip.lastIndexOf(':'); const v4 = ip.slice(i + 1);
    if (!net.isIPv4(v4)) return null;
    const n = v4Int(v4); ip = `${ip.slice(0, i + 1)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const parts = ip.split('::');
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length === 2 ? (parts[1] ? parts[1].split(':') : []) : null;
  let groups;
  if (tail === null) groups = head;
  else { const fill = 8 - head.length - tail.length; if (fill < 0) return null; groups = [...head, ...Array(fill).fill('0'), ...tail]; }
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  return nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : nums;
}
const embeddedV4 = (hi, lo) => `${hi >>> 8}.${hi & 255}.${lo >>> 8}.${lo & 255}`;

function blockedV6(g) {
  if (g.slice(0, 6).every((x) => x === 0)) return true;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return blockedV4(embeddedV4(g[6], g[7]));
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).every((x) => x === 0) ? blockedV4(embeddedV4(g[6], g[7])) : true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  if ((g[0] >> 8) === 0xff) return true;
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return true;
  if (g[0] === 0x2002) return blockedV4(embeddedV4(g[1], g[2]));
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  return false;
}

export function isBlockedIp(ip) {
  if (net.isIPv4(ip)) return blockedV4(ip);
  if (net.isIPv6(ip)) { const g = parseV6(ip); return g === null ? true : blockedV6(g); }
  return true;
}

const stripBrackets = (h) => (h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h);

export function assertSafeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new SsrfError('BAD_URL', 'Invalid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new SsrfError('BAD_SCHEME', 'Only http and https URLs are allowed');
  if (u.username || u.password) throw new SsrfError('CREDENTIALS_IN_URL', 'URLs with embedded credentials are not allowed');
  const port = u.port === '' ? (u.protocol === 'https:' ? 443 : 80) : Number(u.port);
  if (port !== 80 && port !== 443) throw new SsrfError('BAD_PORT', 'Only ports 80 and 443 are allowed');
  const host = stripBrackets(u.hostname);
  if (!host) throw new SsrfError('BAD_URL', 'Missing host');
  if (/(^|\.)(localhost|local|internal|localdomain)$/.test(host)) throw new SsrfError('BLOCKED_HOST', 'Host is not allowed');
  if (net.isIP(host) && isBlockedIp(host)) throw new SsrfError('BLOCKED_ADDRESS', 'Address is not allowed');
  return u;
}

export async function resolveSafe(host, lookup = dns.lookup) {
  const h = stripBrackets(host);
  if (net.isIP(h)) { if (isBlockedIp(h)) throw new SsrfError('BLOCKED_ADDRESS', 'Address is not allowed'); return [{ address: h, family: net.isIP(h) }]; }
  let addrs;
  try { addrs = await lookup(h, { all: true, verbatim: true }); } catch { throw new SsrfError('DNS_FAILED', 'Could not resolve host'); }
  if (!Array.isArray(addrs) || addrs.length === 0) throw new SsrfError('DNS_FAILED', 'Could not resolve host');
  if (addrs.some((a) => isBlockedIp(a.address))) throw new SsrfError('BLOCKED_ADDRESS', 'Host resolves to a non-public address');
  return addrs;
}

export async function readLimited(stream, maxBytes) {
  const chunks = []; let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > maxBytes) { stream.destroy?.(); throw new SsrfError('TOO_LARGE', `Response exceeds ${maxBytes} bytes`); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function requestOnce(u, addr, { timeoutMs }) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: stripBrackets(u.hostname), port: u.port || (u.protocol === 'https:' ? 443 : 80), path: `${u.pathname}${u.search}`, method: 'GET',
      headers: { host: u.host, 'user-agent': 'HAMXELL-Importer/1', accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.1', 'accept-encoding': 'identity' },
      lookup: (_h, o, cb) => (o?.all ? cb(null, [{ address: addr.address, family: addr.family }]) : cb(null, addr.address, addr.family)),
      timeout: timeoutMs,
    }, (res) => resolve({ status: res.statusCode, headers: res.headers, stream: res, destroy: () => res.destroy() }));
    req.on('timeout', () => req.destroy(new SsrfError('TIMEOUT', 'Request timed out')));
    req.on('error', (e) => reject(e instanceof SsrfError ? e : new SsrfError('NETWORK', 'Request failed')));
    req.end();
  });
}

export async function safeFetch(rawUrl, { maxRedirects = 3, timeoutMs = 10_000, maxBytes = 5 * 1024 * 1024, lookup = dns.lookup, request = requestOnce } = {}) {
  const run = async () => {
    let url = rawUrl;
    for (let hop = 0; ; hop++) {
      const u = assertSafeUrl(url);
      const addrs = await resolveSafe(u.hostname, lookup);
      const res = await request(u, addrs[0], { timeoutMs });
      if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
        res.destroy?.();
        if (hop >= maxRedirects) throw new SsrfError('TOO_MANY_REDIRECTS', `More than ${maxRedirects} redirects`);
        try { url = new URL(res.headers.location, u).toString(); } catch { throw new SsrfError('BAD_URL', 'Invalid redirect target'); }
        continue;
      }
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) { res.destroy?.(); throw new SsrfError('TOO_LARGE', `Response exceeds ${maxBytes} bytes`); }
      return { status: res.status, headers: res.headers, body: await readLimited(res.stream, maxBytes), finalUrl: u.toString() };
    }
  };
  let timer;
  const deadline = new Promise((_, rej) => { timer = setTimeout(() => rej(new SsrfError('TIMEOUT', 'Import timed out')), timeoutMs * (maxRedirects + 1)); });
  try { return await Promise.race([run(), deadline]); } finally { clearTimeout(timer); }
}
