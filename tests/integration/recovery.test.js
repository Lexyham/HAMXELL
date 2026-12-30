import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { boot, client, OWNER, ORIGIN, projectBody } from '../helpers.js';
import { createApp } from '../../server/src/app/createApp.js';
import { totpAt } from '../../server/src/core/crypto.js';
import { passwordResets } from '../../server/src/database/schema.js';
import { resetRateLimits } from '../../server/src/middleware/security.js';

let t; let sent = []; let providerStatus = 200;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); sent = []; providerStatus = 200; });

const mailApp = () => createApp({ config: t.config, db: t.db, pool: t.pool, cache: t.cache, storage: { put: async () => {}, get: async () => Buffer.alloc(0) }, logger: { error() {}, warn() {}, log() {} },
  integrations: { email: { fetchImpl: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: providerStatus < 300, status: providerStatus, json: async () => ({ id: 'm1' }) }; } } } });
const configured = async () => {
  const built = mailApp(); const c = client(built.app); await c.login();
  expect((await c.put('/api/admin/settings/integrations/email', { provider: 'RESEND', fromEmail: 'me@hamxell.test', fromName: 'Me', apiKey: 're_SECRET_KEY_123456' })).status).toBe(200);
  return { built, c };
};
const ask = (app, body = { email: OWNER.email }, headers = { origin: ORIGIN }) => app.request('/api/admin/auth/password-reset/request', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const confirm = (app, body, headers = { origin: ORIGIN }) => app.request('/api/admin/auth/password-reset/confirm', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const tokenFrom = (msg) => /#reset=([A-Za-z0-9_-]+)/.exec(msg.body.text)[1];
const NEW_PW = 'a brand new long passphrase';

describe('password reset by email', () => {
  it('answers every request the same way and sends nothing for unknown addresses or an unconfigured mailer', async () => {
    const unconfigured = await ask(t.app); const stranger = await ask(t.app, { email: 'nobody@hamxell.test' });
    expect(unconfigured.status).toBe(202); expect(stranger.status).toBe(202);
    expect(await unconfigured.json()).toEqual(await stranger.json());
    expect(await t.db.select().from(passwordResets)).toHaveLength(0);
    const { built } = await configured();
    await ask(built.app, { email: 'nobody@hamxell.test' }); await built.services.passwordReset.drain();
    expect(sent).toHaveLength(0); expect(await t.db.select().from(passwordResets)).toHaveLength(0);
  });

  it('emails a one-time link, stores only a hash, resets the password, ends every session and cannot be replayed', async () => {
    const { built } = await configured();
    const live = client(built.app); await live.login();
    expect((await ask(built.app)).status).toBe(202); await built.services.passwordReset.drain();
    expect(sent).toHaveLength(1);
    expect(sent[0].body.to).toEqual([OWNER.email]);
    const token = tokenFrom(sent[0]);
    expect(sent[0].body.text).toContain(`${ORIGIN}/backdoor/#reset=`);
    const rows = await t.db.select().from(passwordResets);
    expect(rows).toHaveLength(1); expect(JSON.stringify(rows)).not.toContain(token);
    expect((await confirm(built.app, { token, newPassword: 'short' })).status).toBe(422);
    expect((await confirm(built.app, { token, newPassword: NEW_PW })).status).toBe(200); await built.services.passwordReset.drain();
    expect((await live.get('/api/admin/auth/session')).status).toBe(401);
    expect((await client(built.app).login(OWNER)).res.status).toBe(401);
    expect((await client(built.app).login({ ...OWNER, password: NEW_PW })).res.status).toBe(200);
    expect((await confirm(built.app, { token, newPassword: `${NEW_PW} again` })).status).toBe(400);
    expect(sent.at(-1).body.subject).toMatch(/changed/i); expect(sent.at(-1).body.text).not.toContain(token);
  });

  it('refuses expired, unknown and malformed tokens with one generic error', async () => {
    const { built } = await configured();
    await ask(built.app); await built.services.passwordReset.drain();
    const token = tokenFrom(sent[0]);
    await t.db.update(passwordResets).set({ expiresAt: new Date(Date.now() - 1000) });
    const expired = await confirm(built.app, { token, newPassword: NEW_PW });
    const unknown = await confirm(built.app, { token: 'x'.repeat(43), newPassword: NEW_PW });
    expect(expired.status).toBe(400); expect(unknown.status).toBe(400);
    expect((await expired.json()).error.code).toBe('RESET_INVALID'); expect((await unknown.json()).error.code).toBe('RESET_INVALID');
    expect((await confirm(built.app, { token: 'bad token!', newPassword: NEW_PW })).status).toBe(422);
  });

  it('does not email twice within a minute, and a newer link retires the older one', async () => {
    const { built } = await configured();
    await ask(built.app); await ask(built.app); await built.services.passwordReset.drain();
    expect(sent).toHaveLength(1);
    const first = tokenFrom(sent[0]);
    await t.db.update(passwordResets).set({ createdAt: new Date(Date.now() - 120_000) });
    await ask(built.app); await built.services.passwordReset.drain();
    expect(sent).toHaveLength(2);
    expect((await confirm(built.app, { token: first, newPassword: NEW_PW })).status).toBe(400);
    expect((await confirm(built.app, { token: tokenFrom(sent[1]), newPassword: NEW_PW })).status).toBe(200);
  });

  it('with two-factor on, the link alone is not enough: a code is required and wrong codes burn the link', async () => {
    const { built, c } = await configured();
    const { secret } = (await (await c.post('/api/admin/auth/totp/setup')).json()).data;
    await c.post('/api/admin/auth/totp/confirm', { code: totpAt(secret) });
    await ask(built.app); await built.services.passwordReset.drain();
    const token = tokenFrom(sent.at(-1));
    const missing = await confirm(built.app, { token, newPassword: NEW_PW });
    expect(missing.status).toBe(401); expect((await missing.json()).error.code).toBe('TOTP_REQUIRED');
    for (let i = 0; i < 5; i += 1) expect((await confirm(built.app, { token, newPassword: NEW_PW, totp: '123456' })).status).toBe(401);
    expect((await confirm(built.app, { token, newPassword: NEW_PW, totp: totpAt(secret, Date.now() + 30_000) })).status).toBe(400);
    expect((await client(built.app).login(OWNER)).res.status).not.toBe(200);

    resetRateLimits(); await t.db.update(passwordResets).set({ createdAt: new Date(Date.now() - 120_000) });
    await ask(built.app); await built.services.passwordReset.drain();
    const ok = await confirm(built.app, { token: tokenFrom(sent.at(-1)), newPassword: NEW_PW, totp: totpAt(secret, Date.now() + 30_000) });
    expect(ok.status).toBe(200);
    const [row] = await t.db.select().from(passwordResets).where(eq(passwordResets.failedAttempts, 0));
    expect(row.usedAt).not.toBeNull();
  });

  it('rate-limits requests, rejects foreign origins, and survives a failing mail provider', async () => {
    const { built } = await configured();
    expect((await ask(built.app, { email: OWNER.email }, { origin: 'https://evil.example' })).status).toBe(403);
    providerStatus = 500;
    expect((await ask(built.app)).status).toBe(202); await built.services.passwordReset.drain();
    const failed = await t.db.execute(`select action from audit_logs where action like 'auth.password_reset.%' order by created_at`);
    expect(failed.rows.map((r) => r.action)).toContain('auth.password_reset.email_failed');
    resetRateLimits();
    for (let i = 0; i < 3; i += 1) expect((await ask(built.app, { email: `x${i}@hamxell.test` })).status).toBe(202);
    expect((await ask(built.app, { email: 'x9@hamxell.test' })).status).toBe(429);
  });
});

describe('redirect manager', () => {
  const adminClient = async () => { const c = client(t.app); await c.login(); return c; };
  const make = (c, body) => c.post('/api/admin/redirects', { fromPath: '/old', toTarget: '/projects', ...body });
  const page = (path, init) => t.app.request(path, init);

  it('is owner-only and rejects unsafe or platform paths', async () => {
    expect((await t.app.request('/api/admin/redirects')).status).toBe(401);
    const c = await adminClient();
    const bad = [{ fromPath: '/' }, { fromPath: '/api/v1/x' }, { fromPath: '/backdoor' }, { fromPath: '/media/abc' }, { fromPath: '/robots.txt' }, { fromPath: 'old' }, { fromPath: '//evil.example/x' }, { fromPath: '/a?b=1' }, { fromPath: '/a b' },
      { toTarget: '//evil.example' }, { toTarget: 'javascript:alert(1)' }, { toTarget: 'http://plain.example' }, { toTarget: 'https://user:pw@example.com' }, { toTarget: '/backdoor' }, { toTarget: '/api/admin/x' }, { statusCode: 200 }, { toTarget: '/a\\b' }];
    for (const b of bad) expect((await make(c, b)).status, JSON.stringify(b)).toBe(422);
    expect((await make(c, { fromPath: '/ok/', toTarget: 'https://example.com/new' })).status).toBe(201);
    expect((await (await c.get('/api/admin/redirects')).json()).data[0].fromPath).toBe('/ok');
  });

  it('serves redirects with the right status and caching, keeps the query, tolerates a trailing slash and counts hits', async () => {
    const c = await adminClient();
    await make(c, { fromPath: '/old-page', toTarget: '/projects', statusCode: 301 });
    await make(c, { fromPath: '/temp', toTarget: 'https://example.com/x', statusCode: 302 });
    const perm = await page('/old-page/?ref=mail');
    expect(perm.status).toBe(301); expect(perm.headers.get('location')).toBe('/projects?ref=mail'); expect(perm.headers.get('cache-control')).toBe('public, max-age=300');
    const temp = await page('/temp');
    expect(temp.status).toBe(302); expect(temp.headers.get('location')).toBe('https://example.com/x'); expect(temp.headers.get('cache-control')).toBe('no-store');
    expect((await page('/old-page', { method: 'HEAD' })).status).toBe(301);
    expect((await page('/old-page', { method: 'POST' })).status).toBe(405);
    expect((await page('/nothing-here')).status).toBe(404);
    await new Promise((r) => setTimeout(r, 100));
    const list = (await (await c.get('/api/admin/redirects')).json()).data;
    expect(list.find((r) => r.fromPath === '/old-page').hitCount).toBe(2); expect(list.find((r) => r.fromPath === '/old-page').lastHitAt).toBeTruthy();
  });

  it('applies edits, deactivation and deletion immediately and guards against stale saves and duplicates', async () => {
    const c = await adminClient();
    const r = (await (await make(c, { fromPath: '/a', toTarget: '/projects' })).json()).data;
    expect((await page('/a')).status).toBe(301);
    expect((await make(c, { fromPath: '/a', toTarget: '/about' })).status).toBe(409);
    const off = await c.patch(`/api/admin/redirects/${r.id}`, { isActive: false, expectedRevision: r.revision });
    expect(off.status).toBe(200); expect((await page('/a')).status).toBe(404);
    expect((await c.patch(`/api/admin/redirects/${r.id}`, { isActive: true, expectedRevision: r.revision })).status).toBe(409);
    await c.patch(`/api/admin/redirects/${r.id}`, { isActive: true, toTarget: '/about', statusCode: 308, expectedRevision: r.revision + 1 });
    const moved = await page('/a'); expect(moved.status).toBe(308); expect(moved.headers.get('location')).toBe('/about');
    expect((await c.del(`/api/admin/redirects/${r.id}`)).status).toBe(204); expect((await page('/a')).status).toBe(404);
    expect((await c.del(`/api/admin/redirects/${r.id}`)).status).toBe(404);
  });

  it('refuses loops and over-long chains, but allows ordinary chains', async () => {
    const c = await adminClient();
    expect((await make(c, { fromPath: '/self', toTarget: '/self/?x=1' })).status).toBe(422);
    await make(c, { fromPath: '/a', toTarget: '/b' }); await make(c, { fromPath: '/b', toTarget: '/c' });
    expect((await (await make(c, { fromPath: '/c', toTarget: '/a' })).json()).error.code).toBe('REDIRECT_LOOP');
    expect((await make(c, { fromPath: '/c', toTarget: '/d' })).status).toBe(201);
    const list = (await (await c.get('/api/admin/redirects')).json()).data; const b = list.find((x) => x.fromPath === '/b');
    expect((await c.patch(`/api/admin/redirects/${b.id}`, { toTarget: '/a', expectedRevision: b.revision })).status).toBe(422);
    for (let i = 0; i < 10; i += 1) expect((await make(c, { fromPath: `/h${i}`, toTarget: `/h${i + 1}` })).status).toBe(201);
    expect((await (await make(c, { fromPath: '/h10', toTarget: '/h11' })).json()).error.code).toBe('REDIRECT_CHAIN_TOO_LONG');
    expect((await make(c, { fromPath: '/z9', toTarget: '/z10' })).status).toBe(201);
    for (let i = 8; i >= 0; i -= 1) await make(c, { fromPath: `/z${i}`, toTarget: `/z${i + 1}` });
    expect((await make(c, { fromPath: '/z-1', toTarget: '/z0' })).status).toBe(422);
  });

  it('will not shadow a live project address, but lets a deleted project redirect to its replacement', async () => {
    const c = await adminClient();
    const p = (await (await c.post('/api/admin/projects', projectBody({ slug: 'atlas' }))).json()).data;
    expect((await (await make(c, { fromPath: '/projects/atlas', toTarget: '/projects' })).json()).error.code).toBe('PATH_IN_USE');
    expect((await c.del(`/api/admin/projects/${p.id}`)).status).toBeLessThan(300);
    expect((await make(c, { fromPath: '/projects/atlas', toTarget: '/projects' })).status).toBe(201);
    expect((await page('/projects/atlas')).status).toBe(301);
  });
});
