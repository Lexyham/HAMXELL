import { describe, it, expect } from 'vitest';
import { CSP, baseSecurityHeaders } from '../../server/src/middleware/security.js';

describe('response security headers (single source for Hono and Astro responses)', () => {
  it('CSP has no unsafe-inline / unsafe-eval / wildcard sources', () => {
    expect(CSP).not.toContain('unsafe-inline'); expect(CSP).not.toContain('unsafe-eval'); expect(CSP).not.toMatch(/\s\*(\s|;|$)/);
  });
  it('CSP forbids framing, plugins and base-tag hijack', () => {
    for (const d of ["frame-ancestors 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'self'", "default-src 'self'"]) expect(CSP).toContain(d);
  });
  it('sets the blueprint §16.8 header set', () => {
    const h = baseSecurityHeaders(false);
    for (const k of ['Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'X-Frame-Options']) expect(k in h).toBe(true);
    expect(h['X-Content-Type-Options']).toBe('nosniff');
  });
  it('HSTS only in production', () => {
    expect('Strict-Transport-Security' in baseSecurityHeaders(false)).toBe(false);
    expect(baseSecurityHeaders(true)['Strict-Transport-Security']).toMatch(/max-age=63072000/);
  });
});
