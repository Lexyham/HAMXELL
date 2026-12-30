import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { router } from '../../core/router.js';
import { parse, readJson, conflict, notFound } from '../../core/errors.js';
import { contentDrafts as d } from '../../database/schema.js';

const uuid = z.string().uuid();
const params = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['project', 'journal', 'capability', 'announcement', 'notification', 'redirect']), key: z.union([uuid, z.literal('new')]) }),
  z.object({ type: z.literal('page'), key: z.enum(['ABOUT', 'MANIFESTO', 'COLLABORATION']) }),
]);
// Raw form values, deliberately not content-validated: a draft may be half finished.
const body = z.object({
  data: z.record(z.string().max(60), z.union([z.string().max(100_000), z.boolean(), z.null(), z.array(z.string().max(200)).max(100)])),
  baseRevision: z.number().int().positive().nullable(),
  expectedVersion: z.number().int().min(0),
}).strict();
const view = (r) => ({ data: r.data, baseRevision: r.baseRevision, version: r.version, updatedAt: r.updatedAt.toISOString() });

export function draftRoutes({ db }) {
  const r = router();
  const at = (p) => and(eq(d.entityType, p.type), eq(d.entityKey, p.key));
  r.get('/drafts/:type/:key', async (c) => {
    const [row] = await db.select().from(d).where(at(parse(params, c.req.param())));
    return c.json({ data: row ? view(row) : null });
  });
  r.put('/drafts/:type/:key', bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Draft too large', details: [] } }, 413) }), async (c) => {
    const p = parse(params, c.req.param()); const { data, baseRevision, expectedVersion } = parse(body, await readJson(c));
    // 0 means "no draft yet". A stale version never overwrites what another tab or device saved.
    const rows = expectedVersion === 0
      ? await db.insert(d).values({ entityType: p.type, entityKey: p.key, data, baseRevision }).onConflictDoNothing().returning()
      : await db.update(d).set({ data, baseRevision, version: sql`${d.version} + 1`, updatedAt: new Date() }).where(and(at(p), eq(d.version, expectedVersion))).returning();
    if (!rows.length) throw conflict('DRAFT_CONFLICT', 'This draft was changed in another tab or device');
    return c.json({ data: view(rows[0]) });
  });
  r.delete('/drafts/:type/:key', async (c) => {
    const rows = await db.delete(d).where(at(parse(params, c.req.param()))).returning({ k: d.entityKey });
    if (!rows.length) throw notFound('draft');
    return c.body(null, 204);
  });
  return r;
}
