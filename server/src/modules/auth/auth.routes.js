import { router } from '../../core/router.js';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { parse, unauthorized, forbidden, readJson } from '../../core/errors.js';
import { loginSchema } from '../../../../shared/validation/project.js';
import { totpConfirmSchema, passwordConfirmSchema, changePasswordSchema } from '../../../../shared/validation/admin.js';
import { rateLimit } from '../../middleware/security.js';
import { originMatches } from '../../config/devGuard.js';
import { passwordResetRequestSchema, passwordResetConfirmSchema } from '../../../../shared/validation/redirects.js';

export const COOKIE = 'hxc_session';
const uaFamily = (ua = '') => /firefox/i.test(ua) ? 'firefox' : /edg/i.test(ua) ? 'edge' : /chrome|chromium/i.test(ua) ? 'chrome' : /safari/i.test(ua) ? 'safari' : 'other';

export function requireAdmin({ auth, config }) {
  return async (c, next) => {
    const a = await auth.authenticate(getCookie(c, COOKIE));
    if (!a) throw unauthorized();
    if (a.user.role !== 'OWNER') throw forbidden();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      const origin = c.req.header('origin');
      if (!originMatches(origin, config.PUBLIC_ORIGIN, config.NODE_ENV === 'development')) throw forbidden('Origin not allowed');
      if (!auth.verifyCsrf(a.session, c.req.header('x-csrf-token'))) throw forbidden('Invalid CSRF token');
    }
    c.set('auth', a);
    await next();
  };
}

export function authRoutes({ auth, config, audit, passwordReset }) {
  const r = router();
  const sameOrigin = (c) => { const origin = c.req.header('origin'); if (origin && !originMatches(origin, config.PUBLIC_ORIGIN, config.NODE_ENV === 'development')) throw forbidden('Origin not allowed'); };
  r.post('/password-reset/request', rateLimit({ name: 'pwreset-request', limit: 3, windowMs: 15 * 60_000 }), async (c) => {
    sameOrigin(c);
    await passwordReset.request(parse(passwordResetRequestSchema, await readJson(c)).email);
    c.header('Cache-Control', 'no-store');
    return c.json({ data: { accepted: true } }, 202);
  });
  r.post('/password-reset/confirm', rateLimit({ name: 'pwreset-confirm', limit: 10, windowMs: 15 * 60_000 }), async (c) => {
    sameOrigin(c);
    await passwordReset.confirm(parse(passwordResetConfirmSchema, await readJson(c)));
    c.header('Cache-Control', 'no-store');
    return c.json({ data: { ok: true } });
  });
  r.post('/login', rateLimit({ name: 'login', limit: config.LOGIN_RATE_LIMIT, windowMs: 15 * 60_000 }), async (c) => {
    const origin = c.req.header('origin');
    if (origin && !originMatches(origin, config.PUBLIC_ORIGIN, config.NODE_ENV === 'development')) throw forbidden('Origin not allowed');
    const body = parse(loginSchema, await c.req.json());
    const { token, session, user, usedRecovery } = await auth.login({ ...body, userAgentFamily: uaFamily(c.req.header('user-agent')) });
    setCookie(c, COOKIE, token, { httpOnly: true, secure: config.isProd, sameSite: 'Strict', path: '/', maxAge: config.SESSION_ABSOLUTE_HOURS * 3600 });
    await audit({ actorUserId: user.id, action: usedRecovery ? 'auth.login.recovery_code' : 'auth.login' });
    return c.json({ data: { csrfToken: auth.csrfTokenFor(session), user: { id: user.id, email: user.email, role: user.role, totpEnabled: user.totpEnabled } } });
  });
  const guard = requireAdmin({ auth, config });
  r.get('/session', guard, async (c) => { const { session, user } = c.get('auth');
    return c.json({ data: { recoveryCodesRemaining: user.totpEnabled ? await auth.recoveryCodesRemaining(user.id) : null, csrfToken: auth.csrfTokenFor(session), user: { id: user.id, email: user.email, role: user.role, totpEnabled: user.totpEnabled } } }); });
  r.post('/logout', guard, async (c) => { await auth.logout(c.get('auth').session.id); deleteCookie(c, COOKIE, { path: '/' }); await audit({ actorUserId: c.get('auth').user.id, action: 'auth.logout' }); return c.json({ data: { ok: true } }); });
  r.post('/totp/setup', guard, async (c) => c.json({ data: await auth.totpSetup(c.get('auth').user.id) }));
  r.post('/totp/confirm', guard, async (c) => {
    const { code } = parse(totpConfirmSchema, await readJson(c));
    const out = await auth.totpConfirm(c.get('auth').user.id, code, c.get('auth').session.id);
    await audit({ actorUserId: c.get('auth').user.id, action: 'auth.totp.enabled' });
    c.header('Cache-Control', 'no-store');
    return c.json({ data: out });
  });
  r.post('/recovery-codes', guard, rateLimit({ name: 'reauth', limit: 5, windowMs: 15 * 60_000 }), async (c) => {
    const { password } = parse(passwordConfirmSchema, await readJson(c));
    const out = await auth.regenerateRecoveryCodes(c.get('auth').user.id, password);
    await audit({ actorUserId: c.get('auth').user.id, action: 'auth.recovery.regenerated' });
    c.header('Cache-Control', 'no-store');
    return c.json({ data: out });
  });
  r.post('/password', guard, rateLimit({ name: 'reauth', limit: 5, windowMs: 15 * 60_000 }), async (c) => {
    const { currentPassword, newPassword } = parse(changePasswordSchema, await readJson(c));
    const { user, session } = c.get('auth');
    await auth.changePassword(user.id, currentPassword, newPassword, session.id);
    await audit({ actorUserId: user.id, action: 'auth.password.changed' });
    return c.json({ data: { ok: true } });
  });
  return r;
}
