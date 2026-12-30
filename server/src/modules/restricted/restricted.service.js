import { and, eq, isNull, lt } from 'drizzle-orm';
import { restrictedGrants } from '../../database/schema.js';
import { hmac } from '../../core/crypto.js';
import { createGrantService, GRANT_TTL_MS } from './grant.js';

export function createDbGrantStore(db) {
  return {
    async create({ id, expiresAt }) {
      await db.insert(restrictedGrants).values({ id, expiresAt: new Date(expiresAt) });
      await db.delete(restrictedGrants).where(lt(restrictedGrants.expiresAt, new Date(Date.now() - 86_400_000)));
    },
    async get(id) {
      const [r] = await db.select().from(restrictedGrants).where(eq(restrictedGrants.id, id));
      return r ? { id: r.id, expiresAt: r.expiresAt.getTime(), revokedAt: r.revokedAt?.getTime() ?? null } : null;
    },
    async revoke(id) { await db.update(restrictedGrants).set({ revokedAt: new Date() }).where(and(eq(restrictedGrants.id, id), isNull(restrictedGrants.revokedAt))); },
    async revokeAll() { await db.update(restrictedGrants).set({ revokedAt: new Date() }).where(isNull(restrictedGrants.revokedAt)); },
  };
}

export function createRestrictedService({ db, config, analytics, ttlMs = GRANT_TTL_MS }) {
  const grants = createGrantService({ secret: hmac(config.SERVER_SECRET, 'restricted-grant-signing.v1'), store: createDbGrantStore(db), ttlMs });
  return {
    async check(cookieValue) {
      const r = await grants.verify(cookieValue);
      return r.ok ? { granted: true, expiresAt: new Date(r.expiresAt).toISOString(), id: r.id } : { granted: false };
    },
    async issue({ visitId, userAgent }) {
      const g = await grants.issue();
      await analytics.recordGate({ type: 'GATE_COMPLETE', visitId, userAgent });
      return g;
    },
    async revoke(cookieValue) {
      const r = await grants.verify(cookieValue);
      if (r.ok) await grants.revoke(r.id);
    },
    revokeAll: () => grants.revokeAll(),
  };
}
