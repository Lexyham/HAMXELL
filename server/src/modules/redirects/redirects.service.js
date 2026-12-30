import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { redirects, projects } from '../../database/schema.js';
import { conflict, notFound, AppError } from '../../core/errors.js';
import { parseTarget } from '../../../../shared/validation/redirects.js';

const TAG = 'redirects';
const MAX_HOPS = 10;
const view = (r) => ({ id: r.id, fromPath: r.fromPath, toTarget: r.toTarget, statusCode: r.statusCode, isActive: r.isActive, note: r.note, hitCount: r.hitCount, lastHitAt: r.lastHitAt?.toISOString() ?? null, revision: r.revision, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() });
const uniqueViolation = (e) => (e?.code ?? e?.cause?.code) === '23505';

export function createRedirectsService({ db, cache, audit }) {
  const activeMap = () => cache.remember('redirects:active', [TAG], async () => {
    const rows = await db.select().from(redirects).where(eq(redirects.isActive, true));
    return new Map(rows.map((r) => [r.fromPath, { id: r.id, to: r.toTarget, status: r.statusCode }]));
  });

  async function assertAllowed(candidate, ignoreId) {
    const to = parseTarget(candidate.toTarget);
    if (to?.kind === 'internal' && to.path === candidate.fromPath) throw new AppError(422, 'REDIRECT_LOOP', 'A redirect cannot point to itself');
    const slug = /^\/projects\/([^/]+)$/.exec(candidate.fromPath)?.[1];
    if (slug) {
      const [p] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.slug, slug), isNull(projects.deletedAt)));
      if (p) throw new AppError(422, 'PATH_IN_USE', 'A live project already uses this address. Unpublish or delete it first, or choose another path');
    }
    if (!candidate.isActive || to?.kind !== 'internal') return;
    const rows = await db.select().from(redirects).where(eq(redirects.isActive, true));
    const forward = new Map(rows.filter((r) => r.id !== ignoreId).map((r) => [r.fromPath, r.toTarget]));
    forward.set(candidate.fromPath, candidate.toTarget);
    const internalPath = (target) => { const t = parseTarget(target); return t?.kind === 'internal' ? t.path : null; };
    const behind = new Map();
    for (const [from, target] of forward) { const p = internalPath(target); if (p) behind.set(p, [...(behind.get(p) ?? []), from]); }
    const hopsAhead = (at, seen) => {
      if (seen.has(at)) throw new AppError(422, 'REDIRECT_LOOP', 'This would create a redirect loop');
      const next = forward.get(at); if (next === undefined) return 0;
      const p = internalPath(next); if (!p) return 1;
      return 1 + hopsAhead(p, new Set(seen).add(at));
    };
    const hopsBehind = (at, seen) => {
      if (seen.has(at)) throw new AppError(422, 'REDIRECT_LOOP', 'This would create a redirect loop');
      return Math.max(0, ...(behind.get(at) ?? []).map((from) => 1 + hopsBehind(from, new Set(seen).add(at))));
    };
    const total = hopsBehind(candidate.fromPath, new Set()) + hopsAhead(candidate.fromPath, new Set());
    if (total > MAX_HOPS) throw new AppError(422, 'REDIRECT_CHAIN_TOO_LONG', `This would create a chain of ${total} redirects; keep chains to ${MAX_HOPS} or fewer, or point the first one at the final page`);
  }

  const svc = {
    async list() { return (await db.select().from(redirects).orderBy(desc(redirects.updatedAt))).map(view); },
    async get(id) { const [r] = await db.select().from(redirects).where(eq(redirects.id, id)); if (!r) throw notFound('redirect'); return view(r); },
    async create(input, actor) {
      await assertAllowed(input, null);
      try {
        const [r] = await db.insert(redirects).values(input).returning();
        await cache.invalidate([TAG]);
        await audit({ actorUserId: actor, action: 'redirect.created', entityType: 'redirect', entityId: r.id, metadata: { fromPath: r.fromPath, statusCode: r.statusCode } });
        return view(r);
      } catch (e) { if (uniqueViolation(e)) throw conflict('PATH_TAKEN', 'A redirect for this path already exists'); throw e; }
    },
    async update(id, { expectedRevision, ...patch }, actor) {
      const [cur] = await db.select().from(redirects).where(eq(redirects.id, id)); if (!cur) throw notFound('redirect');
      await assertAllowed({ ...view(cur), ...patch }, id);
      try {
        const rows = await db.update(redirects).set({ ...patch, revision: sql`${redirects.revision} + 1`, updatedAt: new Date() }).where(and(eq(redirects.id, id), eq(redirects.revision, expectedRevision))).returning();
        if (!rows.length) throw conflict('REVISION_CONFLICT', 'Redirect was modified by someone else', { currentRevision: cur.revision });
        await cache.invalidate([TAG]);
        await audit({ actorUserId: actor, action: 'redirect.updated', entityType: 'redirect', entityId: id, metadata: { fromPath: rows[0].fromPath } });
        return view(rows[0]);
      } catch (e) { if (uniqueViolation(e)) throw conflict('PATH_TAKEN', 'A redirect for this path already exists'); throw e; }
    },
    async remove(id, actor) {
      const rows = await db.delete(redirects).where(eq(redirects.id, id)).returning({ id: redirects.id, fromPath: redirects.fromPath });
      if (!rows.length) throw notFound('redirect');
      await cache.invalidate([TAG]);
      await audit({ actorUserId: actor, action: 'redirect.deleted', entityType: 'redirect', entityId: id, metadata: { fromPath: rows[0].fromPath } });
    },
    async resolve(path) {
      const key = path.length > 1 ? path.replace(/\/+$/, '') : path;
      return (await activeMap()).get(key) ?? null;
    },
    recordHit(id) {
      return db.update(redirects).set({ hitCount: sql`${redirects.hitCount} + 1`, lastHitAt: new Date() }).where(eq(redirects.id, id)).catch(() => {});
    },
  };
  return svc;
}
