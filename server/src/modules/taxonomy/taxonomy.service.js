import { and, eq, ne, sql } from 'drizzle-orm';
import { categories, tags, technologies, projects } from '../../database/schema.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { slugifyName } from '../../../../shared/validation/taxonomy.js';

const TABLES = { categories, tags, technologies };
const JSON_COLUMN = { tags: 'tags', technologies: 'technologies' };
const JOIN = { tags: { table: 'project_tags', column: 'tag_id' }, technologies: { table: 'project_technologies', column: 'technology_id' } };
const TAG = 'projects';
const uniqueViolation = (e) => (e?.code ?? e?.cause?.code) === '23505';
const view = (r, extra = {}) => ({ id: r.id, name: r.name, slug: r.slug, description: r.description, revision: r.revision, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), ...extra });
const LISTABLE = sql`p.deleted_at is null and p.publication_status = 'PUBLISHED' and p.lifecycle_status <> 'ARCHIVED'`;

export function createTaxonomyService({ db, cache, audit }) {
  const table = (kind) => { const t = TABLES[kind]; if (!t) throw new AppError(404, 'NOT_FOUND', 'Unknown taxonomy'); return t; };

  async function usageCounts(kind, scope = sql`p.deleted_at is null`) {
    const j = JOIN[kind];
    const rows = kind === 'categories'
      ? await db.execute(sql`select c.id, count(p.id)::int as n from categories c left join projects p on p.category = c.name and ${scope} group by c.id`)
      : await db.execute(sql`select x.id, count(p.id)::int as n from ${sql.raw(kind)} x left join ${sql.raw(j.table)} j on j.${sql.raw(j.column)} = x.id left join projects p on p.id = j.project_id and ${scope} group by x.id`);
    return new Map(rows.rows.map((r) => [r.id, r.n]));
  }

  async function rewriteProjects(dbx, kind, from, to) {
    if (kind === 'categories') {
      await dbx.update(projects).set({ category: to ?? '', updatedAt: new Date() }).where(eq(projects.category, from));
      return;
    }
    const col = sql.raw(JSON_COLUMN[kind]);
    const swapped = sql`case when e.value = ${from}::text then ${to}::text else e.value end`;
    await dbx.execute(sql`update projects set ${col} = (
        select coalesce(jsonb_agg(${swapped} order by e.ord) filter (where ${swapped} is not null), '[]'::jsonb)
        from jsonb_array_elements_text(${col}) with ordinality as e(value, ord)
      ), updated_at = now()
      where ${col} @> ${JSON.stringify([from])}::jsonb`);
  }

  const bust = () => cache.invalidate([TAG, 'taxonomy']);

  const svc = {
    async listAll() {
      const out = {};
      for (const kind of Object.keys(TABLES)) out[kind] = await svc.list(kind);
      return out;
    },
    async list(kind) {
      const t = table(kind);
      const rows = await db.select().from(t).orderBy(sql`lower(${t.name})`);
      const counts = await usageCounts(kind);
      return rows.map((r) => view(r, { usage: counts.get(r.id) ?? 0 }));
    },
    async create(kind, input, actor) {
      const t = table(kind);
      try {
        const [r] = await db.insert(t).values({ name: input.name, slug: slugifyName(input.name) || undefined, description: input.description ?? '' }).returning();
        await audit({ actorUserId: actor, action: `taxonomy.${kind}.created`, entityType: kind, entityId: r.id, metadata: { name: r.name } });
        await bust();
        return view(r, { usage: 0 });
      } catch (e) { if (uniqueViolation(e)) throw conflict('NAME_TAKEN', 'An entry with this name already exists'); throw e; }
    },
    async update(kind, id, { expectedRevision, ...patch }, actor) {
      const t = table(kind);
      const [cur] = await db.select().from(t).where(eq(t.id, id)); if (!cur) throw notFound(kind);
      const set = { revision: sql`${t.revision} + 1`, updatedAt: new Date() };
      if (patch.description !== undefined) set.description = patch.description;
      const renaming = patch.name !== undefined && patch.name !== cur.name;
      if (renaming) {
        const slug = slugifyName(patch.name);
        const [clash] = await db.select({ id: t.id, name: t.name }).from(t).where(and(eq(t.slug, slug || '-'), ne(t.id, id)));
        if (clash) throw conflict('NAME_TAKEN', `"${clash.name}" already exists. Merge them instead of renaming`);
        set.name = patch.name; if (slug) set.slug = slug;
      }
      try {
        const updated = await db.transaction(async (tx) => {
          const rows = await tx.update(t).set(set).where(and(eq(t.id, id), eq(t.revision, expectedRevision))).returning();
          if (!rows.length) throw conflict('REVISION_CONFLICT', 'Entry was modified by someone else', { currentRevision: cur.revision });
          if (renaming) { await rewriteProjects(tx, kind, cur.name, patch.name); }
          return rows[0];
        });
        if (renaming) await bust();
        await audit({ actorUserId: actor, action: `taxonomy.${kind}.updated`, entityType: kind, entityId: id, metadata: { from: cur.name, to: updated.name } });
        return view(updated, { usage: (await usageCounts(kind)).get(id) ?? 0 });
      } catch (e) { if (uniqueViolation(e)) throw conflict('NAME_TAKEN', 'An entry with this name already exists'); throw e; }
    },
    async merge(kind, id, intoId, actor) {
      const t = table(kind);
      if (id === intoId) throw new AppError(422, 'VALIDATION_FAILED', 'Choose a different entry to merge into');
      const [from] = await db.select().from(t).where(eq(t.id, id)); const [into] = await db.select().from(t).where(eq(t.id, intoId));
      if (!from || !into) throw notFound(kind);
      await db.transaction(async (tx) => {
        await rewriteProjects(tx, kind, from.name, into.name);
        await tx.delete(t).where(eq(t.id, id));
      });
      await bust();
      await audit({ actorUserId: actor, action: `taxonomy.${kind}.merged`, entityType: kind, entityId: intoId, metadata: { from: from.name, into: into.name } });
      return view(into, { usage: (await usageCounts(kind)).get(intoId) ?? 0 });
    },
    async remove(kind, id, { force = false } = {}, actor) {
      const t = table(kind);
      const [cur] = await db.select().from(t).where(eq(t.id, id)); if (!cur) throw notFound(kind);
      const used = (await usageCounts(kind, sql`true`)).get(id) ?? 0;
      if (used > 0 && !force) throw conflict('IN_USE', `Used by ${used} project(s). Merge it into another entry, or delete with force to remove it from them`, { usage: used });
      await db.transaction(async (tx) => {
        if (used > 0) { await rewriteProjects(tx, kind, cur.name, null); }
        await tx.delete(t).where(eq(t.id, id));
      });
      await bust();
      await audit({ actorUserId: actor, action: `taxonomy.${kind}.deleted`, entityType: kind, entityId: id, metadata: { name: cur.name, removedFromProjects: used } });
    },
    async publicList() {
      return cache.remember('taxonomy:public', [TAG, 'taxonomy'], async () => {
        const out = {};
        for (const kind of Object.keys(TABLES)) {
          const rows = kind === 'categories'
            ? await db.execute(sql`select c.name, c.slug, c.description, count(p.id)::int as n from categories c join projects p on p.category = c.name and ${LISTABLE} group by c.id order by lower(c.name)`)
            : await db.execute(sql.raw(`select x.name, x.slug, ${kind === 'technologies' ? 'x.description' : "''"} as description, count(p.id)::int as n from ${kind} x join ${JOIN[kind].table} j on j.${JOIN[kind].column} = x.id join projects p on p.id = j.project_id and p.deleted_at is null and p.publication_status = 'PUBLISHED' and p.lifecycle_status <> 'ARCHIVED' group by x.id order by lower(x.name)`));
          out[kind] = rows.rows.map((r) => ({ name: r.name, slug: r.slug, description: r.description, count: r.n }));
        }
        return out;
      });
    },
  };
  return svc;
}
