import { logoSvg } from '../../../shared/branding/logo.js';
import { APPROVED, normalizeTheme } from '../../../shared/validation/theme.js';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { baseSecurityHeaders } from '../middleware/security.js';

import { isPublicPage, pageKey, renderCached } from './htmlCache.js';

const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Not found', details: [] } };
const API_PREFIXES = ['/api/', '/media/', '/backdoor', '/_astro/'];

const sealResponse = (res) => { res.writeHead = () => res; res.write = () => true; res.end = () => res; };

export const isApiPath = (path) => API_PREFIXES.some((p) => path.startsWith(p));

/**
 * @param {{ cache?: any, previewCookie?: ((c: any) => Promise<string | null>) | null, theme?: (() => Promise<string>) | null, web: ((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: (err?: unknown) => void) => unknown) | null, config: { isProd: boolean }, maintenance?: (() => Promise<{ enabled: boolean, message: string }>) | null }} deps
 */
export function webGateway({ web, config, maintenance = null, theme = null, cache = null, previewCookie = null }) {
  const headers = Object.entries(baseSecurityHeaders(config.isProd));
  return async (c) => {
    const incoming = c.env?.incoming;
    const outgoing = c.env?.outgoing;
    if (isApiPath(c.req.path)) return c.json(NOT_FOUND, 404);
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.text('Method not allowed', 405, { Allow: 'GET, HEAD' });
    if (maintenance) {
      const isPrivateSitePreview = c.req.path === '/' && !!c.req.query('preview');
      const m = await maintenance();
      if (m?.enabled && !isPrivateSitePreview) {
        const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
        const tone = APPROVED[normalizeTheme(await theme?.())];
        return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>HAMXELL — maintenance</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:${tone.bg};color:${tone.text};font:16px system-ui,sans-serif;text-align:center}main{max-width:32rem;padding:2rem}h1{font-size:1.4rem;letter-spacing:.2em}</style></head><body><main>${logoSvg().replace('<svg ', '<svg width="72" height="72" aria-hidden="true" ')}<h1>HAMXELL</h1><p>${esc(m.message)}</p></main></body></html>`, 503, { 'Retry-After': '300', 'Cache-Control': 'no-store' });
      }
    }
    if (!web || !incoming || !outgoing) return c.json(NOT_FOUND, 404);
    for (const [k, v] of headers) outgoing.setHeader(k, v);
    if (c.req.path.startsWith('/preview/') || (c.req.path === '/' && c.req.query('preview'))) {
      const cookie = previewCookie ? await previewCookie(c) : null;
      if (cookie) outgoing.setHeader('Set-Cookie', cookie);
      outgoing.setHeader('X-Frame-Options', 'SAMEORIGIN');
      outgoing.setHeader('Content-Security-Policy', String(outgoing.getHeader('Content-Security-Policy')).replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
    }
    const key = cache && pageKey(incoming);
    if (key) {
      await renderCached({ cache, key, web, incoming, outgoing });
      return RESPONSE_ALREADY_SENT;
    }
    if (isPublicPage(c.req.path)) outgoing.setHeader('Cache-Control', 'private, no-store');
    await web(incoming, outgoing, (err) => {
      if (outgoing.headersSent) return;
      outgoing.statusCode = err ? 500 : 404;
      outgoing.end(err ? 'Internal error' : 'Not found');
    });
    if (!outgoing.writableEnded) outgoing.end();
    if (c.req.method === 'HEAD') sealResponse(outgoing);
    return RESPONSE_ALREADY_SENT;
  };
}
