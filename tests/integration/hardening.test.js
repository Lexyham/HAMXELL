import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER } from '../helpers.js';
import { totpAt } from '../../server/src/core/crypto.js';
import { resolveClientIp } from '../../server/src/middleware/security.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

async function enrollTotp() {
  const c = client(t.app); await c.login();
  const { secret } = (await (await c.post('/api/admin/auth/totp/setup')).json()).data;
  const out = (await (await c.post('/api/admin/auth/totp/confirm', { code: totpAt(secret) })).json()).data;
  return { c, secret, codes: out.recoveryCodes };
}
const nextCode = (secret, n = 1) => totpAt(secret, Date.now() + n * 30_000);

describe('TOTP replay protection', () => {
  it('a code can be used once; reuse within its window is rejected', async () => {
    const { secret } = await enrollTotp();
    const code = nextCode(secret);
    expect((await client(t.app).login({ ...OWNER, totp: code })).res.status).toBe(200);
    expect((await client(t.app).login({ ...OWNER, totp: code })).res.status).toBe(401);
  });
});

describe('recovery codes', () => {
  it('issues 10 well-formed codes once and stores only hashes', async () => {
    const { codes } = await enrollTotp();
    expect(codes).toHaveLength(10); expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const { rows } = await t.pool.query('select code_hash from recovery_codes');
    expect(rows).toHaveLength(10); expect(JSON.stringify(rows)).not.toContain(codes[0].replace('-', ''));
  });
  it('each code logs in exactly once and the remaining count drops', async () => {
    const { codes } = await enrollTotp();
    const a = client(t.app); expect((await a.login({ ...OWNER, totp: codes[0] })).res.status).toBe(200);
    expect((await (await a.get('/api/admin/auth/session')).json()).data.recoveryCodesRemaining).toBe(9);
    expect((await client(t.app).login({ ...OWNER, totp: codes[0] })).res.status).toBe(401);
    expect((await client(t.app).login({ ...OWNER, totp: 'zzzzz-zzzzz' })).res.status).toBe(401);
    const { rows } = await t.pool.query("select action from audit_logs where action like 'auth.login%' order by id");
    expect(rows.map((r) => r.action)).toContain('auth.login.recovery_code');
  });
  it('a recovery code cannot be spent twice by concurrent requests', async () => {
    const { codes } = await enrollTotp();
    const results = await Promise.all(Array.from({ length: 6 }, () => client(t.app).login({ ...OWNER, totp: codes[1] })));
    expect(results.filter((r) => r.res.status === 200)).toHaveLength(1);
  });
  it('regeneration needs the password and invalidates the old set', async () => {
    const { c, codes } = await enrollTotp();
    expect((await c.post('/api/admin/auth/recovery-codes', { password: 'wrong-password-123' })).status).toBe(403);
    const fresh = (await (await c.post('/api/admin/auth/recovery-codes', { password: OWNER.password })).json()).data.recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect((await client(t.app).login({ ...OWNER, totp: codes[2] })).res.status).toBe(401);
    expect((await client(t.app).login({ ...OWNER, totp: fresh[0] })).res.status).toBe(200);
  });
});

describe('password change & offline reset', () => {
  it('validates, revokes other sessions, and the old password stops working', async () => {
    const other = client(t.app); await other.login(); const c = client(t.app); await c.login();
    expect((await c.post('/api/admin/auth/password', { currentPassword: 'nope-nope-nope-1', newPassword: 'a-brand-new-password' })).status).toBe(403);
    expect((await c.post('/api/admin/auth/password', { currentPassword: OWNER.password, newPassword: 'short' })).status).toBe(422);
    expect((await c.post('/api/admin/auth/password', { currentPassword: OWNER.password, newPassword: OWNER.password })).status).toBe(422);
    expect((await c.post('/api/admin/auth/password', { currentPassword: OWNER.password, newPassword: 'a-brand-new-password' })).status).toBe(200);
    expect((await other.get('/api/admin/projects')).status).toBe(401);
    expect((await c.get('/api/admin/projects')).status).toBe(200);
    expect((await client(t.app).login(OWNER)).res.status).toBe(401);
    expect((await client(t.app).login({ email: OWNER.email, password: 'a-brand-new-password' })).res.status).toBe(200);
  });
  it('resetOwnerAccess clears lockout, revokes all sessions and can disable TOTP', async () => {
    const { c } = await enrollTotp();
    for (let i = 0; i < 5; i++) await client(t.app).login({ email: OWNER.email, password: 'wrong-wrong-wrong' });
    expect((await client(t.app).login(OWNER)).json.error.code).toBe('ACCOUNT_LOCKED');
    await t.services.auth.resetOwnerAccess(OWNER.email, 'recovered-password-1', { disableTotp: true });
    expect((await c.get('/api/admin/projects')).status).toBe(401);
    expect((await client(t.app).login({ email: OWNER.email, password: 'recovered-password-1' })).res.status).toBe(200);
  });
});

describe('trusted proxy handling', () => {
  it('resolveClientIp ignores X-Forwarded-For unless hops are configured, and reads from the right', () => {
    expect(resolveClientIp({ socketIp: '10.0.0.5', xff: '1.2.3.4', hops: 0 })).toBe('10.0.0.5');
    expect(resolveClientIp({ socketIp: '10.0.0.5', xff: '6.6.6.6, 1.2.3.4', hops: 1 })).toBe('1.2.3.4');
    expect(resolveClientIp({ socketIp: '10.0.0.5', xff: '6.6.6.6, 1.2.3.4, 9.9.9.9', hops: 2 })).toBe('1.2.3.4');
    expect(resolveClientIp({ socketIp: '10.0.0.5', xff: '', hops: 1 })).toBe('10.0.0.5');
  });
  const post = (app, ip) => app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: JSON.stringify({ name: 'A', email: 'a@b.co', message: 'hello there friend' }) });
  it('with 0 hops a spoofed header cannot evade the rate limit', async () => {
    let last; for (let i = 0; i < 7; i++) last = await post(t.app, `7.7.7.${i}`);
    expect(last.status).toBe(429);
  });
  it('with 1 hop distinct real clients get separate buckets, and a spoofed prefix does not help', async () => {
    const p = await boot({ TRUST_PROXY_HOPS: '1' });
    try {
      for (let i = 0; i < 5; i++) expect((await post(p.app, `evil-${i}, 5.5.5.5`)).status).toBe(202);
      expect((await post(p.app, 'evil-x, 5.5.5.5')).status).toBe(429);
      expect((await post(p.app, 'whatever, 6.6.6.6')).status).toBe(202);
    } finally { await p.stop(); }
  });
});
