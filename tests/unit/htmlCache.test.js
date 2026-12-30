import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { pageKey, renderCached } from '../../server/src/app/htmlCache.js';

const req = (url, headers = {}, method = 'GET') => ({ url, method, headers: { host: 'a.test', ...headers } });
function res() {
  const headers = {};
  return Object.assign(new EventEmitter(), {
    statusCode: 200, sent: '',
    setHeader(k, v) { headers[k.toLowerCase()] = v; }, getHeader: (k) => headers[k.toLowerCase()],
    writeHead() { return this; }, write() { return true; }, end(b) { this.sent = String(b); return this; },
  });
}
function fakeCache() {
  const m = new Map();
  return { generation: 0, getPage: (k) => m.get(k) ?? null, setPage(k, b, g) { if (g === this.generation) m.set(k, b); } };
}
const page = (body, status = 200, extra = {}) => (_i, o) => { o.writeHead(status, { 'content-type': 'text/html', ...extra }); o.write(body); o.end(); };
const run = async (cache, web, url = '/') => { const o = res(); await renderCached({ cache, key: pageKey(req(url)), web, incoming: req(url), outgoing: o }); return o; };

describe('public HTML cache', () => {
  it('refuses credentials, writes and private paths', () => {
    expect(pageKey(req('/', { cookie: 'x=1' }))).toBeNull();
    expect(pageKey(req('/', { authorization: 'Bearer x' }))).toBeNull();
    expect(pageKey(req('/', {}, 'POST'))).toBeNull();
    for (const p of ['/restricted', '/restricted/projects', '/preview/abc', '/contact', '/backdoor', '/api/v1/site']) expect(pageKey(req(p))).toBeNull();
  });
  it('normalises query order and isolates hosts and queries', () => {
    expect(pageKey(req('/projects?b=2&a=1'))).toBe(pageKey(req('/projects?a=1&b=2')));
    expect(pageKey(req('/projects?a=1'))).not.toBe(pageKey(req('/projects?a=2')));
    expect(pageKey(req('/', { host: 'evil.test' }))).not.toBe(pageKey(req('/')));
  });
  it('misses then hits', async () => {
    const cache = fakeCache();
    expect((await run(cache, page('one'))).getHeader('x-cache')).toBe('MISS');
    const second = await run(cache, page('two'));
    expect([second.getHeader('x-cache'), second.sent]).toEqual(['HIT', 'one']);
  });
  it('never stores redirects, errors, cookies or private responses', async () => {
    for (const web of [page('r', 302), page('e', 500), page('c', 200, { 'set-cookie': 'a=1' }), page('p', 200, { 'cache-control': 'private' })]) {
      const cache = fakeCache();
      await run(cache, web);
      expect((await run(cache, page('fresh'))).sent).toBe('fresh');
    }
  });
  it('drops a render overtaken by an invalidation', async () => {
    const cache = fakeCache();
    await run(cache, (i, o) => { cache.generation++; page('stale')(i, o); });
    expect((await run(cache, page('fresh'))).sent).toBe('fresh');
  });
});
