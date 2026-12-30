import { describe, it, expect } from 'vitest';
import { createGrantService, createMemoryGrantStore, validateAcknowledgments, isVisible, shareMetadataMode, CONTEXTS, GRANT_TTL_MS, grantCookieAttributes, REQUIRED_ACKS } from '../../server/src/modules/restricted/grant.js';

const SECRET = 'x'.repeat(48);
const mk = (t0 = 1_000_000) => { const clock = { t: t0 }; const store = createMemoryGrantStore(); return { clock, store, svc: createGrantService({ secret: SECRET, store, now: () => clock.t }) }; };

describe('acknowledgement gate (§5.1)', () => {
  const all = { responsibility: true, risksRead: true, ageDeclaration: true };
  it('requires at least three mandatory acknowledgements', () => expect(REQUIRED_ACKS.length >= 3).toBe(true));
  it('passes only when every one is strictly true', () => expect(validateAcknowledgments(all).ok).toBe(true));
  it.each([[{}], [null], [undefined], [{ ...all, ageDeclaration: false }], [{ ...all, risksRead: 'true' }], [{ ...all, responsibility: 1 }], [{ responsibility: true, risksRead: true }]])('rejects %j', (b) => expect(validateAcknowledgments(b).ok).toBe(false));
  it('reports exactly what is missing', () => expect(validateAcknowledgments({ responsibility: true }).missing).toEqual(['risksRead', 'ageDeclaration']));
});

describe('grant tokens (§3.3)', () => {
  it('issues a token that verifies, lasts 4 hours, then expires', async () => {
    const { clock, svc } = mk(); const g = await svc.issue();
    expect(g.expiresAt - clock.t).toBe(GRANT_TTL_MS);
    expect((await svc.verify(g.value)).ok).toBe(true);
    clock.t += GRANT_TTL_MS - 1; expect((await svc.verify(g.value)).ok).toBe(true);
    clock.t += 2; expect((await svc.verify(g.value)).ok).toBe(false);
  });
  it('rejects tampering: edited expiry, edited id, edited signature, other secret', async () => {
    const { svc, store, clock } = mk(); const g = await svc.issue(); const [v, id, exp, sig] = g.value.split('.');
    expect((await svc.verify([v, id, String(Number(exp) + 99999), sig].join('.'))).ok).toBe(false);
    expect((await svc.verify([v, 'A'.repeat(22), exp, sig].join('.'))).ok).toBe(false);
    expect((await svc.verify([v, id, exp, `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`].join('.'))).ok).toBe(false);
    const other = createGrantService({ secret: 'y'.repeat(48), store, now: () => clock.t });
    expect((await other.verify(g.value)).ok).toBe(false);
  });
  it('rejects malformed input of every shape', async () => {
    const { svc } = mk();
    for (const bad of [undefined, null, '', 'v1', 'a.b.c.d', 'v2.a.1.s', 'v1..1.s', 42, {}, 'v1.' + 'A'.repeat(22) + '.-5.s']) expect((await svc.verify(bad)).ok).toBe(false);
  });
  it('is revocable: single grant and revokeAll (admin status change)', async () => {
    const { svc } = mk(); const a = await svc.issue(); const b = await svc.issue();
    await svc.revoke((await svc.verify(a.value)).id);
    expect((await svc.verify(a.value)).ok).toBe(false); expect((await svc.verify(b.value)).ok).toBe(true);
    await svc.revokeAll(); expect((await svc.verify(b.value)).ok).toBe(false);
  });
  it('a validly signed token with no server-side record is refused', async () => {
    const { svc, store } = mk(); const g = await svc.issue(); store.get = async () => null;
    expect((await svc.verify(g.value)).ok).toBe(false);
  });
  it('refuses a weak secret', () => expect(() => createGrantService({ secret: 'short', store: createMemoryGrantStore() })).toThrow());
  it('cookie is HttpOnly, SameSite=Strict and a session cookie', () => {
    const a = grantCookieAttributes(true);
    expect(a.httpOnly).toBe(true); expect(a.sameSite).toBe('Strict'); expect(a.secure).toBe(true); expect('maxAge' in a || 'expires' in a).toBe(false);
  });
});

describe('visibility matrix (HXC §1.2)', () => {
  const standard = ['standard-list', 'search', 'recommendation', 'sitemap'];
  it('DRAFT is never visible, even with a grant', () => { for (const c of CONTEXTS) expect(isVisible('DRAFT', c, { hasGrant: true })).toBe(false); });
  it('UNLISTED appears only on its direct URL', () => { for (const c of CONTEXTS) expect(isVisible('UNLISTED', c)).toBe(c === 'detail'); });
  it('PUBLISHED appears in every standard context and never in restricted ones', () => {
    for (const c of standard) expect(isVisible('PUBLISHED', c)).toBe(true);
    expect(isVisible('PUBLISHED', 'detail')).toBe(true); expect(isVisible('PUBLISHED', 'restricted-list')).toBe(false);
  });
  it('RESTRICTED never leaks into standard contexts, with or without a grant', () => {
    for (const c of standard) { expect(isVisible('RESTRICTED', c)).toBe(false); expect(isVisible('RESTRICTED', c, { hasGrant: true })).toBe(false); }
  });
  it('RESTRICTED is reachable only with a grant', () => {
    for (const c of ['detail', 'restricted-list', 'restricted-search']) { expect(isVisible('RESTRICTED', c)).toBe(false); expect(isVisible('RESTRICTED', c, { hasGrant: true })).toBe(true); }
  });
  it('fails closed on unknown status or context', () => { expect(isVisible('WHATEVER', 'detail')).toBe(false); expect(isVisible('PUBLISHED', 'nope')).toBe(false); });
  it('restricted items never expose project metadata to link unfurlers', () => {
    expect(shareMetadataMode('RESTRICTED')).toBe('generic-gate'); expect(shareMetadataMode('PUBLISHED')).toBe('project'); expect(shareMetadataMode('DRAFT')).toBe('none');
  });
});
