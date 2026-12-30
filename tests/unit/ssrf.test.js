import { describe, it, expect } from 'vitest';
import { Readable } from 'node:stream';
import { isBlockedIp, assertSafeUrl, resolveSafe, safeFetch, SsrfError } from '../../server/src/core/ssrf.js';

const catchErr = async (fn) => { try { await fn(); } catch (e) { return e; } return null; };
const PUBLIC = [{ address: '93.184.216.34', family: 4 }];
const res = (status, headers = {}, body = '') => ({ status, headers, stream: Readable.from([Buffer.from(body)]), destroy() {} });

describe('isBlockedIp', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '127.255.255.254', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '198.18.0.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', '2002:7f00:1::1', '2001:db8::1', '::127.0.0.1',
  ])('blocks %s', (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '11.0.0.1', '2606:4700:4700::1111', '2a00:1450:4001::1'])('allows %s', (ip) => expect(isBlockedIp(ip)).toBe(false));
  it('fails closed on garbage', () => { expect(isBlockedIp('not-an-ip')).toBe(true); expect(isBlockedIp('')).toBe(true); });
});

describe('assertSafeUrl', () => {
  it.each([
    'file:///etc/passwd', 'ftp://example.com/', 'gopher://example.com/', 'javascript:alert(1)', 'data:text/html,hi',
    'http://user:pw@example.com/', 'http://example.com:8080/', 'https://example.com:22/',
    'http://localhost/', 'http://foo.localhost/', 'http://printer.local/', 'http://db.internal/',
    'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://127.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/', 'http://0/', 'not a url',
  ])('rejects %s', async (u) => { const e = await catchErr(() => assertSafeUrl(u)); expect(e instanceof SsrfError).toBe(true); });
  it('accepts ordinary public URLs on 80/443', () => {
    expect(assertSafeUrl('https://example.com/a?b=1').hostname).toBe('example.com');
    expect(assertSafeUrl('http://example.com:80/').hostname).toBe('example.com');
    expect(assertSafeUrl('https://example.com:443/').hostname).toBe('example.com');
  });
});

describe('resolveSafe (DNS)', () => {
  it('rejects when ANY resolved address is private (mixed answers)', async () => {
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
    expect((await catchErr(() => resolveSafe('evil.example', lookup))).code).toBe('BLOCKED_ADDRESS');
  });
  it('rejects empty and failing lookups', async () => {
    expect((await catchErr(() => resolveSafe('x.example', async () => []))).code).toBe('DNS_FAILED');
    expect((await catchErr(() => resolveSafe('x.example', async () => { throw new Error('nx'); }))).code).toBe('DNS_FAILED');
  });
  it('returns public addresses unchanged', async () => { expect(await resolveSafe('ok.example', async () => PUBLIC)).toEqual(PUBLIC); });
});

describe('safeFetch', () => {
  it('returns body for a plain 200', async () => {
    const r = await safeFetch('https://ok.example/', { lookup: async () => PUBLIC, request: async () => res(200, { 'content-type': 'text/html' }, '<h1>hi</h1>') });
    expect(r.status).toBe(200); expect(r.body.toString()).toBe('<h1>hi</h1>');
  });
  it('pins the connection to the address it validated', async () => {
    let seen; await safeFetch('https://ok.example/', { lookup: async () => PUBLIC, request: async (_u, addr) => { seen = addr; return res(200); } });
    expect(seen.address).toBe('93.184.216.34');
  });
  it('re-validates redirect targets (public -> cloud metadata address)', async () => {
    const request = async () => res(302, { location: 'http://169.254.169.254/latest/meta-data/' });
    expect((await catchErr(() => safeFetch('https://ok.example/', { lookup: async () => PUBLIC, request }))).code).toBe('BLOCKED_ADDRESS');
  });
  it('catches DNS rebinding on a redirect hop (hostname that now resolves privately)', async () => {
    let n = 0; const lookup = async (h) => (h === 'rebind.example' ? [{ address: '127.0.0.1', family: 4 }] : PUBLIC);
    const request = async () => (n++ === 0 ? res(301, { location: 'https://rebind.example/' }) : res(200));
    expect((await catchErr(() => safeFetch('https://ok.example/', { lookup, request }))).code).toBe('BLOCKED_ADDRESS');
  });
  it('follows exactly 3 redirects and refuses the 4th', async () => {
    const chain = (count) => { let n = 0; return async () => (n++ < count ? res(302, { location: `https://ok.example/${n}` }) : res(200, {}, 'done')); };
    expect((await safeFetch('https://ok.example/', { lookup: async () => PUBLIC, request: chain(3) })).body.toString()).toBe('done');
    expect((await catchErr(() => safeFetch('https://ok.example/', { lookup: async () => PUBLIC, request: chain(4) }))).code).toBe('TOO_MANY_REDIRECTS');
  });
  it('caps the body at maxBytes (stream and declared length)', async () => {
    const big = Buffer.alloc(2048, 97).toString();
    expect((await catchErr(() => safeFetch('https://ok.example/', { maxBytes: 1024, lookup: async () => PUBLIC, request: async () => res(200, {}, big) }))).code).toBe('TOO_LARGE');
    expect((await catchErr(() => safeFetch('https://ok.example/', { maxBytes: 1024, lookup: async () => PUBLIC, request: async () => res(200, { 'content-length': '999999' }, 'x') }))).code).toBe('TOO_LARGE');
  });
  it('times out a hung request', async () => {
    const request = () => new Promise(() => {});
    expect((await catchErr(() => safeFetch('https://ok.example/', { timeoutMs: 20, maxRedirects: 0, lookup: async () => PUBLIC, request }))).code).toBe('TIMEOUT');
  });
});
