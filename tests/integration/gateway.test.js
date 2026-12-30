import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getRequestListener } from '@hono/node-server';
import { boot } from '../helpers.js';
import { createApp } from '../../server/src/app/createApp.js';
import { createLocalStorage } from '../../server/src/modules/media/media.service.js';
import { silent } from '../helpers.js';

let ctx; let server; let base; const seen = [];

const web = (req, res, next) => {
  seen.push({ url: req.url, ip: req.socket.remoteAddress });
  if (req.url.startsWith('/boom')) return next(new Error('render failed'));
  if (req.url.startsWith('/missing')) return next();
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<h1>page</h1>');
};

async function listen(extraEnv) {
  const { loadConfig } = await import('../../server/src/config/index.js');
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: ctx.DATABASE_URL, PUBLIC_ORIGIN: 'http://localhost:4321', ...extraEnv });
  const { app } = createApp({ config, db: ctx.db, pool: ctx.pool, cache: ctx.cache, storage: createLocalStorage(ctx.dir), web, logger: silent });
  const srv = http.createServer(getRequestListener(app.fetch));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, url: `http://127.0.0.1:${srv.address().port}` };
}

beforeAll(async () => { ctx = await boot(); ({ srv: server, url: base } = await listen({})); });
afterAll(async () => { await new Promise((r) => server.close(r)); await ctx.stop(); });

describe('web gateway (Astro pages behind Hono)', () => {
  it('serves pages through Hono with the strict security headers', async () => {
    const r = await fetch(`${base}/anything`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('<h1>page</h1>');
    expect(r.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(seen.at(-1).url).toBe('/anything');
  });

  it('answers HEAD and refuses every other method on pages', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const head = await fetch(`${base}/x`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await head.text()).toBe('');
    await new Promise((r) => setTimeout(r, 50));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await fetch(`${base}/x`, { method, body: method === 'DELETE' ? undefined : 'a=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      expect(r.status).toBe(405);
      expect(r.headers.get('allow')).toBe('GET, HEAD');
    }
  });

  it('never hands API, media, admin or asset paths to the page renderer', async () => {
    const before = seen.length;
    for (const p of ['/api/nope', '/api/v1/nope', '/media/not-a-uuid-at-all/x', '/_astro/missing.js']) {
      const r = await fetch(`${base}${p}`);
      expect(r.status).toBe(404);
      expect(r.headers.get('content-type')).toMatch(/json|text/);
    }
    expect(seen.length).toBe(before);
  });

  it('keeps the plain 404 and 500 fallbacks when the renderer declines or fails', async () => {
    const miss = await fetch(`${base}/missing`);
    expect(miss.status).toBe(404);
    expect(await miss.text()).toBe('Not found');
    const boom = await fetch(`${base}/boom`);
    expect(boom.status).toBe(500);
    expect(await boom.text()).toBe('Internal error');
    expect(boom.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('rate limits page requests per client without touching the API limiter', async () => {
    const { srv, url } = await listen({ PAGE_RATE_LIMIT: '3' });
    try {
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await fetch(`${url}/p${i}`)).status);
      expect(codes).toEqual([200, 200, 200, 429, 429]);
      expect((await fetch(`${url}/api/v1/health`)).status).toBe(200);
    } finally { await new Promise((r) => srv.close(r)); }
  });
});
