import crypto from 'node:crypto';

export const GRANT_COOKIE = 'hxc_restricted_grant';
export const GRANT_TTL_MS = 4 * 60 * 60 * 1000;
export const NO_STORE = 'private, no-store';
export const REQUIRED_ACKS = Object.freeze(['responsibility', 'risksRead', 'ageDeclaration']);

export function validateAcknowledgments(body) {
  const missing = REQUIRED_ACKS.filter((k) => body?.[k] !== true);
  return { ok: missing.length === 0, missing };
}

export const grantCookieAttributes = (isProd) => ({ httpOnly: true, secure: !!isProd, sameSite: /** @type {'Strict'} */ ('Strict'), path: '/' });

const sign = (secret, id, exp) => crypto.createHmac('sha256', secret).update(`restricted.v1.${id}.${exp}`).digest('base64url');
const safeEq = (a, b) => { const A = Buffer.from(a), B = Buffer.from(b); return A.length === B.length && crypto.timingSafeEqual(A, B); };

export function createMemoryGrantStore() {
  const m = new Map();
  return {
    async create(rec) { m.set(rec.id, { ...rec, revokedAt: null }); },
    async get(id) { return m.get(id) ?? null; },
    async revoke(id) { const r = m.get(id); if (r) r.revokedAt = Date.now(); },
    async revokeAll() { for (const r of m.values()) r.revokedAt ??= Date.now(); },
    get size() { return m.size; },
  };
}

export function createGrantService({ secret, store, now = Date.now, ttlMs = GRANT_TTL_MS }) {
  if (!secret || String(secret).length < 32) throw new Error('grant secret must be at least 32 characters');
  return {
    async issue() {
      const id = crypto.randomBytes(16).toString('base64url'); const exp = now() + ttlMs;
      await store.create({ id, expiresAt: exp });
      return { value: `v1.${id}.${exp}.${sign(secret, id, exp)}`, expiresAt: exp };
    },
    async verify(value) {
      const parts = typeof value === 'string' ? value.split('.') : [];
      if (parts.length !== 4 || parts[0] !== 'v1' || !/^[A-Za-z0-9_-]{22}$/.test(parts[1]) || !/^\d{1,15}$/.test(parts[2])) return { ok: false };
      const [, id, expStr, sig] = parts; const exp = Number(expStr);
      if (!safeEq(sign(secret, id, exp), sig)) return { ok: false };
      if (exp <= now()) return { ok: false };
      const rec = await store.get(id);
      if (!rec || rec.revokedAt || rec.expiresAt <= now()) return { ok: false };
      return { ok: true, id, expiresAt: exp };
    },
    revoke: (id) => store.revoke(id),
    revokeAll: () => store.revokeAll(),
  };
}

export const CONTEXTS = Object.freeze(['standard-list', 'search', 'recommendation', 'sitemap', 'detail', 'restricted-list', 'restricted-search']);
export function isVisible(publicationStatus, context, { hasGrant = false } = {}) {
  if (!CONTEXTS.includes(context)) return false;
  switch (publicationStatus) {
    case 'PUBLISHED': return !context.startsWith('restricted-');
    case 'UNLISTED': return context === 'detail';
    case 'RESTRICTED': return hasGrant && (context === 'detail' || context.startsWith('restricted-'));
    default: return false;
  }
}

export const shareMetadataMode = (publicationStatus) => (publicationStatus === 'RESTRICTED' ? 'generic-gate' : publicationStatus === 'PUBLISHED' || publicationStatus === 'UNLISTED' ? 'project' : 'none');
