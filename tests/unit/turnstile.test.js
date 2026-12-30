import { describe, it, expect } from 'vitest';
import { verifyTurnstile, turnstileEnabled, SITEVERIFY_URL } from '../../server/src/modules/inquiries/turnstile.js';
import { buildCsp, CSP, baseSecurityHeaders } from '../../server/src/middleware/security.js';

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => { if (body instanceof Error) throw body; return body; } });
const TOKEN = 'x'.repeat(30);

describe('Turnstile verification', () => {
  it('accepts a successful verdict and sends secret, token and ip', async () => {
    const seen = []; const f = async (url, init) => { seen.push({ url, init }); return { ok: true, status: 200, json: async () => ({ success: true }) }; };
    expect(await verifyTurnstile({ secret: 'S', token: TOKEN, ip: '203.0.113.9', fetchImpl: f })).toEqual({ ok: true });
    expect(seen[0].url).toBe(SITEVERIFY_URL);
    expect(seen[0].init.body.get('secret')).toBe('S'); expect(seen[0].init.body.get('response')).toBe(TOKEN); expect(seen[0].init.body.get('remoteip')).toBe('203.0.113.9');
    expect(seen[0].init.redirect).toBe('error');
  });
  it('omits remoteip for the local placeholder address', async () => {
    let body; await verifyTurnstile({ secret: 'S', token: TOKEN, ip: 'local', fetchImpl: async (u, i) => { body = i.body; return { ok: true, json: async () => ({ success: true }) }; } });
    expect(body.has('remoteip')).toBe(false);
  });
  it('rejects missing, short and oversized tokens without calling Cloudflare', async () => {
    let calls = 0; const f = async () => { calls++; return { ok: true, json: async () => ({ success: true }) }; };
    for (const token of [undefined, '', 'short', 'y'.repeat(2049), 42]) expect(await verifyTurnstile({ secret: 'S', token, fetchImpl: f })).toEqual({ ok: false, reason: 'missing' });
    expect(calls).toBe(0);
  });
  it('rejects a failed verdict', async () => {
    expect(await verifyTurnstile({ secret: 'S', token: TOKEN, fetchImpl: reply(200, { success: false, 'error-codes': ['invalid-input-response'] }) })).toEqual({ ok: false, reason: 'rejected' });
  });
  it('treats network errors, non-200, bad JSON and internal-error as unavailable (fail closed)', async () => {
    const boom = async () => { throw new Error('net'); };
    for (const f of [boom, reply(500, {}), reply(200, new Error('bad json')), reply(200, { success: false, 'error-codes': ['internal-error'] })])
      expect(await verifyTurnstile({ secret: 'S', token: TOKEN, fetchImpl: f })).toEqual({ ok: false, reason: 'unavailable' });
  });
  it('is enabled only when both keys are set', () => {
    expect(turnstileEnabled({ TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: 'b' })).toBe(true);
    expect(turnstileEnabled({ TURNSTILE_SITE_KEY: 'a' })).toBe(false);
    expect(turnstileEnabled({})).toBe(false);
  });
});

describe('Turnstile CSP', () => {
  it('keeps the strict CSP unchanged when disabled', () => {
    expect(CSP).toContain("script-src 'self';"); expect(CSP).toContain("frame-src 'none'"); expect(CSP).not.toContain('cloudflare');
    expect(baseSecurityHeaders(false)['Content-Security-Policy']).toBe(CSP);
  });
  it('allows only challenges.cloudflare.com for scripts and frames when enabled', () => {
    const csp = buildCsp({ turnstile: true });
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com;"); expect(csp).toContain('frame-src https://challenges.cloudflare.com');
    expect(csp).toContain("default-src 'self'"); expect(csp).toContain("frame-ancestors 'none'"); expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("frame-src 'none'");
  });
});
