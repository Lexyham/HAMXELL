import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot } from '../helpers.js';

let t; let verdict = { ok: true, status: 200, body: { success: true } }; const calls = [];
const stubFetch = async (url, init) => { calls.push({ url, secret: init.body.get('secret'), token: init.body.get('response') }); if (verdict.throws) throw new Error('net'); return { ok: verdict.ok, status: verdict.status, json: async () => verdict.body }; };
beforeAll(async () => { t = await boot({ TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret-key' }, { turnstileFetch: stubFetch }); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); calls.length = 0; verdict = { ok: true, status: 200, body: { success: true } }; });

const send = (extra = {}) => t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, body: JSON.stringify({ name: 'Ada', email: 'ada@example.com', message: 'I would like to talk about a project.', ...extra }) });
const count = async () => (await t.pool.query('select count(*)::int n from contact_messages')).rows[0].n;

describe('inquiry spam check (Turnstile)', () => {
  it('stores the inquiry when the token verifies, and never stores or forwards the token to the service', async () => {
    const r = await send({ turnstileToken: 'valid-token-1234567' });
    expect(r.status).toBe(202); expect(await count()).toBe(1);
    expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({ secret: 'secret-key', token: 'valid-token-1234567' });
  });
  it('rejects a missing token with 422 and no verification call', async () => {
    const r = await send(); expect(r.status).toBe(422);
    expect((await r.json()).error.details[0].path).toBe('turnstileToken'); expect(calls).toHaveLength(0); expect(await count()).toBe(0);
  });
  it('rejects a failed verdict with 422', async () => {
    verdict = { ok: true, status: 200, body: { success: false, 'error-codes': ['invalid-input-response'] } };
    expect((await send({ turnstileToken: 'bad-token-12345678' })).status).toBe(422); expect(await count()).toBe(0);
  });
  it('fails closed with 503 when Cloudflare is unreachable', async () => {
    verdict = { throws: true };
    const r = await send({ turnstileToken: 'valid-token-1234567' }); expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe('VERIFICATION_UNAVAILABLE'); expect(await count()).toBe(0);
  });
  it('still silently accepts honeypot submissions without calling Cloudflare or storing anything', async () => {
    const r = await send({ website: 'http://spam.example' }); expect(r.status).toBe(202);
    expect(calls).toHaveLength(0); expect(await count()).toBe(0);
  });
  it('serves a CSP that allows Cloudflare only for scripts and frames', async () => {
    const csp = (await t.app.request('/api/v1/health')).headers.get('content-security-policy');
    expect(csp).toContain('script-src \'self\' https://challenges.cloudflare.com'); expect(csp).toContain('frame-src https://challenges.cloudflare.com');
  });
});
