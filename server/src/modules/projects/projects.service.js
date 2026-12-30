import { buildCsp } from '../../middleware/security.js';
import { EMBED_HOST } from '../../../../shared/validation/project.js';
import { getTableColumns, and, eq, isNull, isNotNull, ne, or, ilike, sql, desc, asc, inArray } from 'drizzle-orm';
import { projects, media, revisions, projectSections, projectRelationships, capabilities } from '../../database/schema.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { hmac, timingSafeEqualStr } from '../../core/crypto.js';

const PUBLIC_STATES = ['PUBLISHED', 'UNLISTED'];
export const POPULARITY_WINDOW_DAYS = 90;
const POPULARITY = sql`(select count(distinct e.session_hash)::int from analytics_events e where e.project_id = ${projects.id} and e.type = 'PROJECT_VIEW' and e.created_at > now() - (${sql.raw(String(POPULARITY_WINDOW_DAYS))} * interval '1 day'))`;
// Owner-ordered featured projects come first; ones not yet ordered follow, most recently updated first.
export const FEATURED_UNORDERED = 1000;
const FEATURE_RANK = sql`(coalesce(${projects.featuredPosition}, ${sql.raw(String(FEATURED_UNORDERED))})::bigint * 100000000000 - floor(extract(epoch from ${projects.updatedAt}))::bigint)`;
const SORTS = {
  featured: { col: FEATURE_RANK, key: 'featureRank', dir: 'asc', num: true },
  newest: { col: projects.publishedAt, key: 'publishedAt', dir: 'desc' },
  updated: { col: projects.updatedAt, key: 'updatedAt', dir: 'desc' },
  alpha: { col: projects.name, key: 'name', dir: 'asc' },
  popular: { col: POPULARITY, key: 'popularity', dir: 'desc', num: true },
};
const sortValue = (S, row) => (S.key === 'name' ? row.name : S.num ? row[S.key] : row[S.key].toISOString());

// The page's frame-src is built from this project's own list every time it is served.
const embedView = (p) => {
  if (!p.embedUrl) return null;
  const hosts = (p.embedDomains ?? []).filter((x) => EMBED_HOST.test(x));
  const host = new URL(p.embedUrl).hostname;
  const allowed = p.embedUrl.startsWith('https://') && hosts.includes(host);
  return { url: p.embedUrl, host, allowed, csp: allowed ? buildCsp({ frameHosts: hosts }) : null };
};

export const publicView = (p) => ({
  id: p.id, slug: p.slug, name: p.name, summary: p.summary, description: p.description,
  lifecycleStatus: p.lifecycleStatus, layout: p.layout, projectType: p.projectType,
  isExperimental: p.isExperimental, isFeatured: p.isFeatured, category: p.category,
  tags: p.tags, technologies: p.technologies, externalUrl: p.externalUrl, embed: embedView(p), demoClass: p.demoClass,
  ogTitle: p.ogTitle, ogDescription: p.ogDescription, ogImageUrl: p.ogImageMediaId ? `/media/${p.ogImageMediaId}` : null,
  reactions: { thumbsUp: p.thumbsUpCount, fire: p.fireCount },
  coverUrl: p.coverMediaId ? `/media/${p.coverMediaId}` : null,
  publishedAt: p.publishedAt?.toISOString() ?? null, updatedAt: p.updatedAt.toISOString(),
});
export const restrictedView = (p) => ({ ...publicView(p), isRestricted: true });
export const adminView = (p) => ({ ...publicView(p), embedDomains: p.embedDomains ?? [], publicationStatus: p.publicationStatus, version: p.version, keywords: p.keywords, coverMediaId: p.coverMediaId, ogImageMediaId: p.ogImageMediaId, featuredPosition: p.featuredPosition, createdAt: p.createdAt.toISOString(), deletedAt: p.deletedAt?.toISOString() ?? null });

const SNAPSHOT_FIELDS = ['name', 'summary', 'description', 'lifecycleStatus', 'layout', 'projectType', 'isExperimental', 'isFeatured', 'category', 'tags', 'technologies', 'keywords', 'coverMediaId', 'externalUrl', 'embedUrl', 'embedDomains', 'demoClass', 'ogTitle', 'ogDescription', 'ogImageMediaId'];
const snapshotOf = (p) => Object.fromEntries(SNAPSHOT_FIELDS.map((k) => [k, p[k] ?? null]));
const REVISION_KEEP = 50;

const pgCode = (e) => e?.code ?? e?.cause?.code;
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const dec = (s) => { try { return JSON.parse(Buffer.from(s, 'base64url').toString()); } catch { throw new AppError(400, 'BAD_CURSOR', 'Invalid cursor'); } };

export function createProjectsService({ db, cache, audit, config, content, hooks = /** @type {{ restrictionChanged?: () => Promise<void> }} */ ({}) }) {
  const visible = and(isNull(projects.deletedAt), inArray(projects.publicationStatus, PUBLIC_STATES));
  const listable = and(isNull(projects.deletedAt), eq(projects.publicationStatus, 'PUBLISHED'), ne(projects.lifecycleStatus, 'ARCHIVED'));
  const restrictedListable = and(isNull(projects.deletedAt), eq(projects.publicationStatus, 'RESTRICTED'), ne(projects.lifecycleStatus, 'ARCHIVED'));
  const restrictedVisible = and(isNull(projects.deletedAt), eq(projects.publicationStatus, 'RESTRICTED'));
  const bust = (slug) => cache.invalidate(['projects', `project:${slug}`, 'changelog']);

  async function assertCover(id, field = 'coverMediaId') {
    if (!id) return;
    const [m] = await db.select({ id: media.id, kind: media.kind, isPrivate: media.isPrivate, processingStatus: media.processingStatus }).from(media)
      .where(and(eq(media.id, id), isNull(media.deletedAt)));
    if (!m || m.kind !== 'IMAGE' || m.isPrivate || m.processingStatus !== 'READY') {
      throw new AppError(422, 'VALIDATION_FAILED', 'Cover and share media must be ready, public images', [{ path: field, message: 'choose a ready, public image' }]);
    }
  }

  async function recordRevision(p, actor, reason = '') {
    await db.insert(revisions).values({ entityType: 'project', entityId: p.id, revision: p.version, snapshot: snapshotOf(p), reason, actorUserId: actor ?? null });
    await db.execute(sql`delete from revisions where entity_type = 'project' and entity_id = ${p.id} and id not in (select id from revisions where entity_type = 'project' and entity_id = ${p.id} order by created_at desc, revision desc limit ${REVISION_KEEP})`);
  }
  async function assertMediaIds(ids) { await assertCover(ids[0], 'coverMediaId'); await assertCover(ids[1], 'ogImageMediaId'); }

  const svc = {
    listPublic(q = {}) { return svc._list('standard', listable, q); },
    listRestricted(q = {}) { return svc._list('restricted', restrictedListable, q); },

    async _list(scope, scopeCondition, q) {
      const limit = Math.min(Math.max(Number(q.limit) || 12, 1), 50);
      const sortName = SORTS[q.sort] ? q.sort : 'newest'; const S = SORTS[sortName];
      const key = `list:${scope}:${JSON.stringify([q.q ?? '', q.keyword ?? '', q.category ?? '', q.tech ?? '', q.lifecycle ?? '', q.type ?? '', q.experimental ?? '', q.featured ?? '', q.year ?? '', sortName, limit, q.cursor ?? ''])}`;
      return cache.remember(key, ['projects'], async () => {
        const conds = [scopeCondition];
        const contains = (v) => `%${String(v).replace(/[%_\\]/g, '\\$&')}%`;
        // Keyword search looks only at the keywords list; general search (q) never does.
        if (q.keyword) conds.push(sql`exists (select 1 from jsonb_array_elements_text(${projects.keywords}) as k(word) where k.word ilike ${contains(q.keyword)})`);
        if (q.q) { const like = contains(q.q); conds.push(or(ilike(projects.name, like), ilike(projects.summary, like), ilike(projects.description, like), sql`${projects.tags}::text ilike ${like}`, sql`${projects.technologies}::text ilike ${like}`)); }
        if (q.category) conds.push(eq(projects.category, q.category));
        if (q.tech) conds.push(sql`${projects.technologies} @> ${JSON.stringify([q.tech])}::jsonb`);
        if (q.lifecycle) conds.push(eq(projects.lifecycleStatus, q.lifecycle));
        if (q.type) conds.push(eq(projects.projectType, q.type));
        if (q.experimental === 'true') conds.push(eq(projects.isExperimental, true));
        if (q.experimental === 'false') conds.push(eq(projects.isExperimental, false));
        if (q.featured === 'true') conds.push(eq(projects.isFeatured, true));
        if (q.year) conds.push(sql`extract(year from ${projects.publishedAt}) = ${Number(q.year)}`);
        const base = and(...conds);
        if (S.key === 'publishedAt') conds.push(isNotNull(projects.publishedAt));
        if (q.cursor) {
          const [v, id] = dec(q.cursor);
          const op = S.dir === 'desc' ? sql`<` : sql`>`;
          conds.push(sql`(${S.col}, ${projects.id}) ${op} (${S.key === 'name' ? sql`${v}` : S.num ? sql`${Number(v)}::bigint` : sql`${v}::timestamptz`}, ${id}::uuid)`);
        }
        const order = S.dir === 'desc' ? [desc(S.col), desc(projects.id)] : [asc(S.col), asc(projects.id)];
        const rows = await db.select({ ...getTableColumns(projects), ...(S.num ? { [S.key]: sql`${S.col}`.mapWith(Number) } : {}) }).from(projects).where(and(...conds)).orderBy(...order).limit(limit + 1);
        const [{ n }] = await db.select({ n: sql`count(*)::int` }).from(projects).where(base);
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        const nextCursor = rows.length > limit ? enc([sortValue(S, last), last.id]) : null;
        return { items: page.map(scope === 'restricted' ? restrictedView : publicView), total: n, nextCursor };
      });
    },

    async facets() {
      return cache.remember('facets', ['projects'], async () => {
        const rows = await db.select({ category: projects.category, tech: projects.technologies, life: projects.lifecycleStatus, exp: projects.isExperimental, featured: projects.isFeatured, at: projects.publishedAt }).from(projects).where(listable);
        const tally = (xs) => Object.entries(xs.reduce((m, x) => { if (x) m[x] = (m[x] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count }));
        return { categories: tally(rows.map((r) => r.category)), technologies: tally(rows.flatMap((r) => r.tech)), lifecycles: tally(rows.map((r) => r.life)),
          years: tally(rows.map((r) => r.at?.getUTCFullYear().toString())).sort((a, b) => b.value.localeCompare(a.value)), experiments: rows.filter((r) => r.exp).length, featured: rows.filter((r) => r.featured).length, total: rows.length };
      });
    },

    async getPublicBySlug(slug) {
      return cache.remember(`project:${slug}`, ['projects', `project:${slug}`], async () => {
        const [p] = await db.select().from(projects).where(and(eq(projects.slug, slug), visible));
        if (!p) return null;
        if (p.lifecycleStatus === 'ARCHIVED') return { gone: true };
        return { project: publicView(p), related: await svc.related(p), sections: await content.sectionsFor(p.id), releases: await content.releasesFor(p.id) };
      });
    },

    async sitemapEntries() {
      return cache.remember('sitemap', ['projects'], async () => {
        const rows = await db.select({ slug: projects.slug, updatedAt: projects.updatedAt }).from(projects).where(listable).orderBy(desc(projects.updatedAt)).limit(5000);
        return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() }));
      });
    },

    async getRestrictedBySlug(slug) {
      return cache.remember(`rproject:${slug}`, ['projects', `project:${slug}`], async () => {
        const [p] = await db.select().from(projects).where(and(eq(projects.slug, slug), restrictedVisible));
        if (!p) return null;
        if (p.lifecycleStatus === 'ARCHIVED') return { gone: true };
        return { project: restrictedView(p), related: await svc.related(p), sections: await content.sectionsFor(p.id), releases: await content.releasesFor(p.id) };
      });
    },

    async related(p, n = 3) {
      const curated = await db.select({ p: projects }).from(projectRelationships).innerJoin(projects, eq(projects.id, projectRelationships.relatedProjectId))
        .where(and(eq(projectRelationships.projectId, p.id), listable)).orderBy(asc(projectRelationships.position)).limit(n);
      if (curated.length >= n) return curated.map(({ p: o }) => publicView(o));
      const taken = new Set([p.id, ...curated.map(({ p: o }) => o.id)]);
      const rows = (await db.select().from(projects).where(and(listable, ne(projects.id, p.id))).orderBy(desc(projects.publishedAt), desc(projects.id)).limit(200)).filter((o) => !taken.has(o.id));
      const score = (o) => (o.category && o.category === p.category ? 2 : 0)
        + o.tags.filter((t) => p.tags.includes(t)).length + o.technologies.filter((t) => p.technologies.includes(t)).length * 1.5;
      const scored = rows.map((o) => [score(o), o]).filter(([s]) => s > 0).map(([s, o]) => [s + (o.projectType === p.projectType ? 0.25 : 0), o]).sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)).slice(0, n - curated.length).map(([, o]) => o);
      return [...curated.map(({ p: o }) => o), ...scored].map(publicView);
    },

    async getPublicByIds(ids, { includeRestricted = false } = {}) {
      if (!ids.length) return [];
      const scope = includeRestricted ? or(visible, restrictedVisible) : visible;
      return db.select().from(projects).where(and(scope, inArray(projects.id, ids)));
    },

    /** Comparison columns in request order. Anything the visitor may not see carries no metadata at all. */
    async compare(ids, { includeRestricted = false } = {}) {
      const found = await db.select().from(projects).where(and(isNull(projects.deletedAt), inArray(projects.id, ids), ne(projects.lifecycleStatus, 'ARCHIVED')));
      const byId = new Map(found.map((p) => [p.id, p]));
      const caps = await db.select({ name: capabilities.name, ids: capabilities.projectIds }).from(capabilities).where(eq(capabilities.isVisible, true)).orderBy(capabilities.position, capabilities.name);
      return ids.map((id) => {
        const p = byId.get(id);
        if (!p || !['PUBLISHED', 'UNLISTED', 'RESTRICTED'].includes(p.publicationStatus)) return { id, state: 'unavailable' };
        if (p.publicationStatus === 'RESTRICTED' && !includeRestricted) return { id, state: 'locked' };
        return { id, state: 'ok', slug: p.slug, name: p.name, summary: p.summary, coverUrl: p.coverMediaId ? `/media/${p.coverMediaId}` : null,
          lifecycleStatus: p.lifecycleStatus, projectType: p.projectType, category: p.category, technologies: p.technologies,
          releaseYear: p.publishedAt?.getUTCFullYear() ?? null, capabilities: caps.filter((c) => c.ids.includes(p.id)).map((c) => c.name) };
      });
    },

    previewLink(id, sessionId, ttlMs = 10 * 60_000) {
      const exp = Date.now() + ttlMs;
      return { url: `/preview/${id}?exp=${exp}&sig=${hmac(config.SERVER_SECRET, `preview.${id}.${exp}.${sessionId}`)}`, expiresAt: new Date(exp).toISOString() };
    },
    /** True only for an unexpired signature issued to this same session. */
    previewValid(id, exp, sig, sessionId) {
      return Boolean(sessionId && sig && Number(exp) > Date.now() && timingSafeEqualStr(hmac(config.SERVER_SECRET, `preview.${id}.${exp}.${sessionId}`), String(sig)));
    },
    async getPreview(id, exp, sig, sessionId) {
      if (!svc.previewValid(id, exp, sig, sessionId)) throw notFound('preview');
      const [p] = await db.select().from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
      if (!p) throw notFound('preview');
      return { project: publicView(p), related: await svc.related(p), sections: await content.sectionsFor(p.id), releases: await content.releasesFor(p.id) };
    },

    async listAdmin() { return (await db.select().from(projects).where(isNull(projects.deletedAt)).orderBy(desc(projects.updatedAt))).map(adminView); },
    async getAdmin(id) { const [p] = await db.select().from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt))); if (!p) throw notFound('project'); return adminView(p); },

    /** Positions every featured project. Ordering is not a content edit, so versions and update times are left alone. */
    async setFeaturedOrder(orderedIds, actor) {
      await db.transaction(async (tx) => {
        const rows = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.isFeatured, true), isNull(projects.deletedAt))).for('update');
        const featured = new Set(rows.map((r) => r.id));
        if (orderedIds.length !== featured.size || new Set(orderedIds).size !== orderedIds.length || !orderedIds.every((id) => featured.has(id))) {
          throw conflict('FEATURED_CHANGED', 'The featured list has changed. Reload and order it again');
        }
        for (let i = 0; i < orderedIds.length; i++) await tx.update(projects).set({ featuredPosition: i, updatedAt: sql`${projects.updatedAt}` }).where(eq(projects.id, orderedIds[i]));
      });
      await audit({ actorUserId: actor, action: 'project.featured_order', entityType: 'project', metadata: { count: orderedIds.length } });
      await cache.invalidate(['projects']);
      return { orderedIds };
    },

    async create(input, actor) {
      await assertMediaIds([input.coverMediaId, input.ogImageMediaId]);
      if (input.publicationStatus !== 'DRAFT') throw new AppError(422, 'VALIDATION_FAILED', 'New projects start as DRAFT; publish explicitly', [{ path: 'publicationStatus', message: 'must be DRAFT on create' }]);
      const now = new Date();
      try {
        const [p] = await db.insert(projects).values({ ...input, createdAt: now, updatedAt: now }).returning();
        await recordRevision(p, actor, 'created');
        await audit({ actorUserId: actor, action: 'project.create', entityType: 'project', entityId: p.id });
        await bust(p.slug);
        return adminView(p);
      } catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'A project with this slug already exists'); throw e; }
    },

    async update(id, { expectedVersion, ...patch }, actor, reason = '') {
      const [cur] = await db.select().from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
      if (!cur) throw notFound('project');
      if (patch.slug && patch.slug !== cur.slug && cur.publishedAt) throw conflict('SLUG_LOCKED', 'Slug cannot change after first publication');
      if ('coverMediaId' in patch) await assertCover(patch.coverMediaId);
      if ('ogImageMediaId' in patch) await assertCover(patch.ogImageMediaId, 'ogImageMediaId');
      // Publish rules apply when visibility changes, and when a visible project's summary is edited.
      if ((patch.publicationStatus && patch.publicationStatus !== cur.publicationStatus) || ('summary' in patch && patch.summary !== cur.summary)) svc._checkPublishable({ ...cur, ...patch });
      if (patch.publicationStatus && ['PUBLISHED', 'UNLISTED', 'RESTRICTED'].includes(patch.publicationStatus)) {
        await assertMediaIds([Object.hasOwn(patch, 'coverMediaId') ? patch.coverMediaId : cur.coverMediaId, Object.hasOwn(patch, 'ogImageMediaId') ? patch.ogImageMediaId : cur.ogImageMediaId]);
      }
      const restrictionChanged = patch.publicationStatus && patch.publicationStatus !== cur.publicationStatus && (patch.publicationStatus === 'RESTRICTED' || cur.publicationStatus === 'RESTRICTED');
      const publishing = ['PUBLISHED', 'UNLISTED', 'RESTRICTED'].includes(patch.publicationStatus) && !cur.publishedAt;
      const now = new Date();
      let rows;
      try {
        rows = await db.update(projects).set({ ...patch, ...(patch.isFeatured === false ? { featuredPosition: null } : {}), ...(publishing ? { publishedAt: now } : {}), version: sql`${projects.version} + 1`, updatedAt: now })
          .where(and(eq(projects.id, id), eq(projects.version, expectedVersion), isNull(projects.deletedAt))).returning();
      } catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'A project with this slug already exists'); throw e; }
      if (!rows.length) throw conflict('VERSION_CONFLICT', 'Project was modified by someone else', { currentVersion: cur.version });
      const p = rows[0];
      await recordRevision(p, actor, reason);
      await audit({ actorUserId: actor, action: 'project.update', entityType: 'project', entityId: id, metadata: { fields: Object.keys(patch) } });
      await bust(cur.slug); if (p.slug !== cur.slug) await bust(p.slug);
      if (restrictionChanged) await hooks.restrictionChanged?.();
      return adminView(p);
    },

    _checkPublishable(p) {
      if (['PUBLISHED', 'UNLISTED', 'RESTRICTED'].includes(p.publicationStatus)) {
        const missing = [];
        if (!p.summary?.trim()) missing.push({ path: 'summary', message: 'required before publishing' });
        if (!p.name?.trim()) missing.push({ path: 'name', message: 'required before publishing' });
        if (missing.length) throw new AppError(422, 'NOT_PUBLISHABLE', 'Project is missing required content', missing);
      }
    },

    async remove(id, actor) {
      const [before] = await db.select({ s: projects.publicationStatus }).from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
      const [p] = await db.update(projects).set({ deletedAt: new Date(), publicationStatus: 'DRAFT', featuredPosition: null, version: sql`${projects.version} + 1` })
        .where(and(eq(projects.id, id), isNull(projects.deletedAt))).returning();
      if (!p) throw notFound('project');
      if (before?.s === 'RESTRICTED') await hooks.restrictionChanged?.();
      await audit({ actorUserId: actor, action: 'project.delete', entityType: 'project', entityId: id });
      await bust(p.slug);
    },

    async listDeleted() { return (await db.select().from(projects).where(isNotNull(projects.deletedAt)).orderBy(desc(projects.deletedAt)).limit(100)).map(adminView); },
    async restoreDeleted(id, actor) {
      let rows;
      try { rows = await db.update(projects).set({ deletedAt: null, publicationStatus: 'DRAFT', version: sql`${projects.version} + 1`, updatedAt: new Date() }).where(and(eq(projects.id, id), isNotNull(projects.deletedAt))).returning(); }
      catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'Another project now uses this slug'); throw e; }
      if (!rows.length) throw notFound('deleted project');
      await recordRevision(rows[0], actor, 'restored from deletion');
      await audit({ actorUserId: actor, action: 'project.restore_deleted', entityType: 'project', entityId: id });
      await bust(rows[0].slug);
      return adminView(rows[0]);
    },

    async archive(id, expectedVersion, actor) { return svc.update(id, { lifecycleStatus: 'ARCHIVED', expectedVersion }, actor, 'archived'); },
    async unarchive(id, expectedVersion, actor) {
      const [cur] = await db.select().from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
      if (!cur) throw notFound('project');
      if (cur.lifecycleStatus !== 'ARCHIVED') throw conflict('NOT_ARCHIVED', 'Project is not archived');
      const prior = (await db.select().from(revisions).where(and(eq(revisions.entityType, 'project'), eq(revisions.entityId, id))).orderBy(desc(revisions.createdAt), desc(revisions.revision)))
        .find((r) => r.snapshot.lifecycleStatus && r.snapshot.lifecycleStatus !== 'ARCHIVED');
      return svc.update(id, { lifecycleStatus: prior?.snapshot.lifecycleStatus ?? 'RETIRED', expectedVersion }, actor, 'restored from archive');
    },

    async graduate(id, { lifecycleStatus, layout, expectedVersion }, actor) {
      const [cur] = await db.select().from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
      if (!cur) throw notFound('project');
      if (!cur.isExperimental) throw conflict('NOT_EXPERIMENTAL', 'Only experiments can graduate');
      return svc.update(id, { isExperimental: false, lifecycleStatus, ...(layout ? { layout } : {}), expectedVersion }, actor, 'graduated from experiment');
    },

    async duplicate(id, actor) {
      const [cur] = await db.select().from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
      if (!cur) throw notFound('project');
      const base = `${cur.slug}-copy`.slice(0, 72);
      for (let n = 1; n <= 20; n++) {
        const slug = n === 1 ? base : `${base}-${n}`;
        try {
          const created = await db.transaction(async (tx) => {
            const now = new Date();
            const [copy] = await tx.insert(projects).values({
              ...Object.fromEntries(SNAPSHOT_FIELDS.map((k) => [k, cur[k]])), name: `${cur.name} (copy)`.slice(0, 120), slug,
              publicationStatus: 'DRAFT', lifecycleStatus: cur.lifecycleStatus === 'ARCHIVED' ? 'CONCEPT' : cur.lifecycleStatus, createdAt: now, updatedAt: now,
            }).returning();
            const secs = await tx.select().from(projectSections).where(eq(projectSections.projectId, id));
            if (secs.length) await tx.insert(projectSections).values(secs.map(({ id: _i, projectId: _p, createdAt: _c, updatedAt: _u, revision: _r, ...rest }) => ({ ...rest, projectId: copy.id, revision: 1 })));
            return copy;
          });
          await recordRevision(created, actor, `duplicated from ${cur.slug}`);
          await audit({ actorUserId: actor, action: 'project.duplicate', entityType: 'project', entityId: created.id, metadata: { from: id } });
          await bust(created.slug);
          return adminView(created);
        } catch (e) { if (pgCode(e) !== '23505') throw e; }
      }
      throw conflict('SLUG_TAKEN', 'Could not find a free slug for the copy');
    },

    async listRevisions(id) {
      const [d] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)); if (!d) throw notFound('project');
      const rows = await db.select().from(revisions).where(and(eq(revisions.entityType, 'project'), eq(revisions.entityId, id))).orderBy(desc(revisions.createdAt), desc(revisions.revision));
      return rows.map((r) => ({ id: r.id, revision: r.revision, reason: r.reason, createdAt: r.createdAt.toISOString(), snapshot: r.snapshot }));
    },
    async rollback(id, revisionId, expectedVersion, actor) {
      const [rev] = await db.select().from(revisions).where(and(eq(revisions.id, revisionId), eq(revisions.entityType, 'project'), eq(revisions.entityId, id)));
      if (!rev) throw notFound('revision');
      const patch = { ...rev.snapshot };
      if (patch.coverMediaId) { const [m] = await db.select({ id: media.id }).from(media).where(and(eq(media.id, patch.coverMediaId), isNull(media.deletedAt))); if (!m) patch.coverMediaId = null; }
      if (patch.ogImageMediaId) { const [m] = await db.select({ id: media.id }).from(media).where(and(eq(media.id, patch.ogImageMediaId), isNull(media.deletedAt))); if (!m) patch.ogImageMediaId = null; }
      return svc.update(id, { ...patch, expectedVersion }, actor, `rolled back to revision ${rev.revision}`);
    },

    async setRelated(id, relatedIds, actor) {
      await svc.getAdmin(id);
      const unique = [...new Set(relatedIds)].filter((r) => r !== id);
      if (unique.length !== relatedIds.length) throw new AppError(422, 'VALIDATION_FAILED', 'Related projects must be unique and not include the project itself', [{ path: 'relatedIds', message: 'invalid' }]);
      const found = unique.length ? await db.select({ id: projects.id }).from(projects).where(and(inArray(projects.id, unique), isNull(projects.deletedAt))) : [];
      if (found.length !== unique.length) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown related project', [{ path: 'relatedIds', message: 'unknown project' }]);
      await db.transaction(async (tx) => {
        await tx.delete(projectRelationships).where(eq(projectRelationships.projectId, id));
        if (unique.length) await tx.insert(projectRelationships).values(unique.map((relatedProjectId, position) => ({ projectId: id, relatedProjectId, position })));
      });
      await audit({ actorUserId: actor, action: 'project.related', entityType: 'project', entityId: id });
      const [p] = await db.select({ slug: projects.slug }).from(projects).where(eq(projects.id, id));
      await bust(p.slug);
      return { relatedIds: unique };
    },
    async getRelatedIds(id) { return (await db.select({ id: projectRelationships.relatedProjectId }).from(projectRelationships).where(eq(projectRelationships.projectId, id)).orderBy(asc(projectRelationships.position))).map((r) => r.id); },
  };
  return svc;
}
