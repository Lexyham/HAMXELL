import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';

const CSP_PARTS = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
  "font-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'self'",
  "form-action 'self'", "frame-ancestors 'none'", "frame-src 'none'",
];
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
export function buildCsp({ turnstile = false, frameHosts = [] } = {}) {
  if (frameHosts.length) return CSP_PARTS.map((d) => (d === "frame-src 'none'" ? `frame-src ${frameHosts.map((x) => `https://${x}`).join(' ')}` : d)).join('; ');
  if (!turnstile) return CSP_PARTS.join('; ');
  return CSP_PARTS.map((d) => (d === "script-src 'self'" ? `script-src 'self' ${TURNSTILE_ORIGIN}` : d === "frame-src 'none'" ? `frame-src ${TURNSTILE_ORIGIN}` : d)).join('; ');
}
export const CSP = buildCsp();

export function baseSecurityHeaders(isProd, { turnstile = false } = {}) {
  const h = {
    'Content-Security-Policy': turnstile ? buildCsp({ turnstile }) : CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'X-Frame-Options': 'DENY',
  };
  if (isProd) h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  return h;
}

// Adds one origin to the named directives of a policy (creating media-src from default-src's 'self' when absent).
export function allowOrigin(csp, origin, directives) {
  let out = csp;
  for (const d of directives) {
    if (new RegExp(`(^|; )${d} `).test(out)) out = out.replace(new RegExp(`(^|; )(${d} [^;]*)`), `$1$2 ${origin}`);
    else out += `; ${d} 'self' ${origin}`;
  }
  return out;
}

export function securityHeaders(config) {
  return async (c, next) => {
    await next();
    if (c.res === RESPONSE_ALREADY_SENT) return;
    const h = c.res.headers;
    // A route that sets its own Content-Security-Policy or framing rule (documents, the 3D viewer) keeps it.
    for (const [k, v] of Object.entries(baseSecurityHeaders(config.isProd, { turnstile: Boolean(config.TURNSTILE_SITE_KEY && config.TURNSTILE_SECRET_KEY) }))) if (!((k === 'Content-Security-Policy' || k === 'X-Frame-Options') && h.has(k))) h.set(k, v);
    const p = c.req.path;
    const custom = p.startsWith('/media/') || p.startsWith('/media-viewer/');
    if (config.storageOrigin && !custom) {
      let csp = h.get('Content-Security-Policy');
      if (p.startsWith('/backdoor')) csp = allowOrigin(csp, config.storageOrigin, ['connect-src', 'img-src', 'media-src']);
      else if (config.MEDIA_PRESIGN_REDIRECT === 'true') csp = allowOrigin(csp, config.storageOrigin, ['img-src', 'media-src']);
      h.set('Content-Security-Policy', csp);
    }
    if (p.startsWith('/backdoor')) {
      const csp = h.get('Content-Security-Policy').replace(/frame-src ('none'|)/, "frame-src 'self' ");
      h.set('Content-Security-Policy', /(^|; )media-src /.test(csp) ? csp.replace(/(^|; )(media-src [^;]*)/, '$1$2 blob:') : `${csp}; media-src 'self' blob:`);
    }
    if (p.startsWith('/api/admin') || p.startsWith('/backdoor')) {
      h.set('X-Robots-Tag', 'noindex, nofollow'); h.set('Cache-Control', 'no-store');
    }
  };
}

export function resolveClientIp({ socketIp, xff, hops }) {
  if (hops > 0 && xff) {
    const parts = xff.split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length >= hops) return parts[parts.length - hops];
  }
  return socketIp ?? 'local';
}
export const clientIp = (config) => async (c, next) => {
  c.set('clientIp', resolveClientIp({ socketIp: c.env?.incoming?.socket?.remoteAddress, xff: c.req.header('x-forwarded-for'), hops: config.TRUST_PROXY_HOPS }));
  await next();
};

const limiterStores = new Set();
export const resetRateLimits = () => limiterStores.forEach((m) => m.clear());

export function rateLimit({ name, limit, windowMs }) {
  const hits = new Map(); limiterStores.add(hits);
  return async (c, next) => {
    const key = `${name}:${c.get('clientIp') ?? 'local'}`;
    const now = Date.now(); const e = hits.get(key);
    if (!e || e.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++e.n > limit) {
      c.header('Retry-After', String(Math.ceil((e.reset - now) / 1000)));
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests', details: [] } }, 429);
    }
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    await next();
  };
}
