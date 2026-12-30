import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import crypto from 'node:crypto';
import { router } from '../../core/router.js';
import { AppError, forbidden, notFound, parse, readJson } from '../../core/errors.js';
import { rateLimit } from '../../middleware/security.js';
import { originMatches } from '../../config/devGuard.js';
import { GRANT_COOKIE, grantCookieAttributes, REQUIRED_ACKS } from './grant.js';
import { publicProjectListQuerySchema, restrictedAccessSchema, slugParamSchema } from '../../../../shared/validation/admin.js';

export const DEFAULT_NEXT = '/restricted/projects';
const NEXT_PATTERN = /^\/(?:projects|restricted|journal)(?:[/?][\w\-./?=&%]*)?$/;
export const safeNext = (value) => (typeof value === 'string' && !value.includes('//') && NEXT_PATTERN.test(value) ? value : DEFAULT_NEXT);

export function restrictedRoutes({ restricted, projects, config, journal }) {
  const r = router();
  r.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
  });

  const sameOrigin = (c) => { if (!originMatches(c.req.header('origin'), config.PUBLIC_ORIGIN, config.NODE_ENV === 'development')) throw forbidden('Origin not allowed'); };
  const grantOf = (c) => restricted.check(getCookie(c, GRANT_COOKIE));
  const requireGrant = async (c) => {
    const g = await grantOf(c);
    if (!g.granted) throw new AppError(403, 'GATE_REQUIRED', 'Acknowledgment required before the restricted collection can be viewed', []);
    return g;
  };

  r.get('/status', async (c) => {
    const g = await grantOf(c);
    return c.json({ data: { granted: g.granted, expiresAt: g.granted ? g.expiresAt : null, requiredAcknowledgments: REQUIRED_ACKS } });
  });

  r.post('/access', rateLimit({ name: 'restricted-access', limit: 20, windowMs: 10 * 60_000 }), async (c) => {
    sameOrigin(c);
    const isForm = (c.req.header('content-type') ?? '').includes('application/x-www-form-urlencoded');
    let raw;
    if (isForm) {
      const f = await c.req.parseBody();
      const on = (v) => v === 'on' || v === 'true';
      raw = { responsibility: on(f.responsibility), risksRead: on(f.risksRead), ageDeclaration: on(f.ageDeclaration), ...(typeof f.next === 'string' && f.next ? { next: f.next } : {}) };
    } else raw = await readJson(c);
    const parsed = restrictedAccessSchema.safeParse(raw);
    if (!parsed.success) {
      if (isForm) return c.redirect(`/restricted?incomplete=1&next=${encodeURIComponent(safeNext(raw.next))}`, 303);
      parse(restrictedAccessSchema, raw);
    }
    const input = parsed.data;
    const g = await restricted.issue({ visitId: input.visitId ?? crypto.randomUUID(), userAgent: c.req.header('user-agent') ?? '' });
    setCookie(c, GRANT_COOKIE, g.value, grantCookieAttributes(config.isProd));
    const next = safeNext(input.next);
    if (isForm) return c.redirect(next, 303);
    return c.json({ data: { granted: true, expiresAt: new Date(g.expiresAt).toISOString(), next } });
  });

  r.post('/leave', async (c) => {
    sameOrigin(c);
    await restricted.revoke(getCookie(c, GRANT_COOKIE));
    deleteCookie(c, GRANT_COOKIE, { path: '/' });
    if ((c.req.header('content-type') ?? '').includes('application/x-www-form-urlencoded')) return c.redirect('/projects', 303);
    return c.json({ data: { granted: false } });
  });

  r.get('/projects', async (c) => {
    await requireGrant(c);
    return c.json({ data: await projects.listRestricted(parse(publicProjectListQuerySchema, c.req.query())) });
  });

  r.get('/projects/:slug', async (c) => {
    await requireGrant(c);
    const res = await projects.getRestrictedBySlug(parse(slugParamSchema, c.req.param()).slug);
    if (!res) throw notFound('project');
    if (res.gone) throw new AppError(410, 'GONE', 'This project is no longer available');
    return c.json({ data: res });
  });

  r.get('/journal/:slug', async (c) => {
    await requireGrant(c);
    const post = await journal.journalGetRestricted(parse(slugParamSchema, c.req.param()).slug);
    if (!post) throw notFound('post');
    c.header('Cache-Control', 'private, no-store'); c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.json({ data: post });
  });

  return r;
}
