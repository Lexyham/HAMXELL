import { createHmac } from 'node:crypto';
import { and, eq, isNull, desc, asc, sql, inArray } from 'drizzle-orm';
import { projects, projectReleases, projectSections, media, revisions } from '../../database/schema.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { validateBlock, mediaIdsOf, imageIdsOf, upgradeBlock, BLOCK_SCHEMA_VERSION } from '../../../../shared/validation/blocks.js';

const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const dec = (s) => { try { return JSON.parse(Buffer.from(s, 'base64url').toString()); } catch { throw new AppError(400, 'BAD_CURSOR', 'Invalid cursor'); } };
const pgCode = (e) => e?.code ?? e?.cause?.code;

export const releaseView = (r, withVisibility = false) => ({
  id: r.id, version: r.version, releasedAt: r.releasedAt.toISOString(), title: r.title,
  featuresAdded: r.featuresAdded, designChanges: r.designChanges, improvements: r.improvements, bugFixes: r.bugFixes,
  reason: r.reason, media: r.mediaIds.map((m) => `/media/${m}`), reactions: { thumbsUp: r.thumbsUpCount, fire: r.fireCount },
  ...(withVisibility ? { visibility: r.visibility, revision: r.revision, mediaIds: r.mediaIds, updatedAt: r.updatedAt.toISOString() } : {}),
});
export const sectionView = (s, admin = false) => {
  const up = s.blockType === 'rich_text' ? { data: s.data } : upgradeBlock(s.blockType, s.data);
  return {
    id: s.id, kind: s.kind, heading: s.heading, body: s.body,
    blockType: up.recovered ? 'rich_text' : s.blockType, data: up.data,
    ...(admin ? { isVisible: s.isVisible, position: s.position, revision: s.revision, schemaVersion: s.schemaVersion, needsRecovery: !!up.recovered, ...(up.recovered ? { storedType: s.blockType, storedData: s.data } : {}) } : {}),
  };
};

export const MAX_SECTIONS = 100; // the most a single reorder request accepts
const renderable = (s) => s.blockType === 'rich_text' || !upgradeBlock(s.blockType, s.data).recovered;

export function createContentService({ db, cache, audit, secret }) {
  // Stable and opaque: tells stubs apart in feeds without exposing the release id.
  const stubKey = (id) => createHmac('sha256', secret).update(`changelog-stub:${id}`).digest('hex').slice(0, 16);
  const notDeleted = isNull(projects.deletedAt);

  async function project(projectId) {
    const [p] = await db.select({ id: projects.id, slug: projects.slug }).from(projects).where(and(eq(projects.id, projectId), notDeleted));
    if (!p) throw notFound('project');
    return p;
  }
  const bust = (slug) => cache.invalidate(['projects', `project:${slug}`, 'changelog']);

  async function assertMedia(ids) {
    if (!ids?.length) return;
    const rows = await db.select({ id: media.id }).from(media).where(and(inArray(media.id, ids), isNull(media.deletedAt)));
    if (rows.length !== new Set(ids).size) throw new AppError(422, 'VALIDATION_FAILED', 'Supporting media does not exist', [{ path: 'mediaIds', message: 'unknown media' }]);
  }

  const releaseSnapshot = (r) => ({ version: r.version, releasedAt: r.releasedAt.toISOString(), title: r.title, featuresAdded: r.featuresAdded, designChanges: r.designChanges, improvements: r.improvements, bugFixes: r.bugFixes, reason: r.reason, mediaIds: r.mediaIds, visibility: r.visibility });
  async function recordReleaseRevision(r, actor, reason = '') {
    await db.insert(revisions).values({ entityType: 'project_release', entityId: r.id, revision: r.revision, snapshot: releaseSnapshot(r), reason, actorUserId: actor ?? null });
  }

  async function prepareBlock(type, data) {
    if (type === 'rich_text') return { data: {}, schemaVersion: BLOCK_SCHEMA_VERSION };
    const v = validateBlock(type, data);
    if (!v.ok) throw new AppError(422, 'VALIDATION_FAILED', 'Block content is invalid', v.issues);
    const ids = mediaIdsOf(type, v.data);
    if (ids.length) {
      const rows = await db.select({ id: media.id, kind: media.kind }).from(media).where(and(inArray(media.id, ids), isNull(media.deletedAt), eq(media.isPrivate, false)));
      if (rows.length !== new Set(ids).size) throw new AppError(422, 'VALIDATION_FAILED', 'Block media does not exist or is private', [{ path: 'data', message: 'unknown or private media' }]);
      const pictures = new Set(imageIdsOf(type, v.data));
      if (rows.some((m) => pictures.has(m.id) && m.kind !== 'IMAGE')) throw new AppError(422, 'VALIDATION_FAILED', 'That file is not an image', [{ path: 'data', message: 'not image media' }]);
    }
    if (type === 'video' && v.data.mediaId) {
      const [vid] = await db.select().from(media).where(and(eq(media.id, v.data.mediaId), isNull(media.deletedAt)));
      if (!vid || vid.kind !== 'VIDEO') throw new AppError(422, 'VALIDATION_FAILED', 'Block media is not an uploaded video', [{ path: 'data.mediaId', message: 'not a video' }]);
      if (vid.processingStatus !== 'READY') throw new AppError(422, 'VALIDATION_FAILED', vid.processingStatus === 'FAILED' ? 'That video failed to process' : 'That video is still processing; try again in a moment', [{ path: 'data.mediaId', message: vid.processingStatus.toLowerCase() }]);
      if (!v.data.posterMediaId && vid.posterMediaId) v.data.posterMediaId = vid.posterMediaId;
    }
    const expectedKind = { audio: 'AUDIO', document: 'DOCUMENT', model: 'MODEL' }[type];
    if (expectedKind) {
      const [asset] = await db.select({ kind: media.kind, processingStatus: media.processingStatus }).from(media)
        .where(and(eq(media.id, v.data.mediaId), isNull(media.deletedAt), eq(media.isPrivate, false)));
      if (!asset || asset.kind !== expectedKind) throw new AppError(422, 'VALIDATION_FAILED', `Block media is not an uploaded ${type} file`, [{ path: 'data.mediaId', message: `not ${expectedKind.toLowerCase()} media` }]);
      if (type === 'audio' && asset.processingStatus !== 'READY') throw new AppError(422, 'VALIDATION_FAILED', 'That audio is still processing or failed', [{ path: 'data.mediaId', message: asset.processingStatus.toLowerCase() }]);
    }
    return { data: v.data, schemaVersion: BLOCK_SCHEMA_VERSION };
  }

  const svc = {
    async sectionsFor(projectId) {
      const rows = await db.select().from(projectSections).where(and(eq(projectSections.projectId, projectId), eq(projectSections.isVisible, true))).orderBy(asc(projectSections.position));
      // Preview and the live page both read this: a section that cannot be rendered is left out, not shown empty.
      return rows.filter(renderable).map((s) => sectionView(s));
    },
    async releasesFor(projectId) {
      const rows = await db.select().from(projectReleases)
        .where(and(eq(projectReleases.projectId, projectId), isNull(projectReleases.deletedAt), inArray(projectReleases.visibility, ['PROJECT_PAGE', 'PUBLIC_CHANGELOG'])))
        .orderBy(desc(projectReleases.releasedAt), desc(projectReleases.id));
      return rows.map((r) => releaseView(r));
    },

    /** @param {{ cursor?: string, limit?: number | string }} [q] */
    async changelog({ cursor, limit } = {}) {
      const n = Math.min(Math.max(Number(limit) || 20, 1), 50);
      return cache.remember(`changelog:${n}:${cursor ?? ''}`, ['changelog'], async () => {
        const conds = [
          isNull(projectReleases.deletedAt), eq(projectReleases.visibility, 'PUBLIC_CHANGELOG'),
          isNull(projects.deletedAt), inArray(projects.publicationStatus, ['PUBLISHED', 'RESTRICTED']),
        ];
        if (cursor) {
          const [at, id] = dec(cursor);
          conds.push(sql`(${projectReleases.releasedAt}, ${projectReleases.id}) < (${at}::timestamptz, ${id}::uuid)`);
        }
        const rows = await db.select({ r: projectReleases, slug: projects.slug, name: projects.name, status: projects.publicationStatus, life: projects.lifecycleStatus })
          .from(projectReleases).innerJoin(projects, eq(projects.id, projectReleases.projectId))
          .where(and(...conds)).orderBy(desc(projectReleases.releasedAt), desc(projectReleases.id)).limit(n + 1);
        const page = rows.slice(0, n); const last = page.at(-1);
        return {
          items: page.map(({ r, slug, name, status, life }) => (status === 'RESTRICTED'
            ? { restricted: true, key: stubKey(r.id), releasedAt: r.releasedAt.toISOString(), label: 'A restricted project released an update', gateUrl: '/restricted' }
            : { ...releaseView(r), ...(life === 'ARCHIVED' ? { media: [] } : {}), project: { slug, name } })),
          nextCursor: rows.length > n ? enc([last.r.releasedAt.toISOString(), last.r.id]) : null,
        };
      });
    },

    async listReleases(projectId) {
      await project(projectId);
      const rows = await db.select().from(projectReleases).where(and(eq(projectReleases.projectId, projectId), isNull(projectReleases.deletedAt))).orderBy(desc(projectReleases.releasedAt), desc(projectReleases.id));
      return rows.map((r) => releaseView(r, true));
    },
    async listDeletedReleases(projectId) {
      await project(projectId);
      const rows = await db.select().from(projectReleases).where(and(eq(projectReleases.projectId, projectId), sql`${projectReleases.deletedAt} is not null`)).orderBy(desc(projectReleases.deletedAt)).limit(100);
      return rows.map((r) => releaseView(r, true));
    },
    async createRelease(projectId, input, actor) {
      const p = await project(projectId); await assertMedia(input.mediaIds);
      try {
        const [r] = await db.insert(projectReleases).values({ ...input, releasedAt: new Date(input.releasedAt), projectId }).returning();
        await recordReleaseRevision(r, actor, 'created');
        await audit({ actorUserId: actor, action: 'release.create', entityType: 'project_release', entityId: r.id, metadata: { projectId, visibility: r.visibility } });
        await bust(p.slug);
        return releaseView(r, true);
      } catch (e) { if (pgCode(e) === '23505') throw conflict('VERSION_TAKEN', 'This project already has a release with that version'); throw e; }
    },
    async updateRelease(projectId, releaseId, { expectedRevision, ...patch }, actor) {
      const p = await project(projectId);
      const [cur] = await db.select().from(projectReleases).where(and(eq(projectReleases.id, releaseId), eq(projectReleases.projectId, projectId), isNull(projectReleases.deletedAt)));
      if (!cur) throw notFound('release');
      if (patch.mediaIds) await assertMedia(patch.mediaIds);
      const set = { ...patch, ...(patch.releasedAt ? { releasedAt: new Date(patch.releasedAt) } : {}), revision: sql`${projectReleases.revision} + 1`, updatedAt: new Date() };
      let rows;
      try {
        rows = await db.update(projectReleases).set(set).where(and(eq(projectReleases.id, releaseId), eq(projectReleases.revision, expectedRevision), isNull(projectReleases.deletedAt))).returning();
      } catch (e) { if (pgCode(e) === '23505') throw conflict('VERSION_TAKEN', 'This project already has a release with that version'); throw e; }
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Release was modified by someone else', { currentRevision: cur.revision });
      await recordReleaseRevision(rows[0], actor, 'edited');
      await audit({ actorUserId: actor, action: 'release.update', entityType: 'project_release', entityId: releaseId, metadata: { fields: Object.keys(patch) } });
      await bust(p.slug);
      return releaseView(rows[0], true);
    },
    async removeRelease(projectId, releaseId, actor) {
      const p = await project(projectId);
      const rows = await db.update(projectReleases).set({ deletedAt: new Date(), visibility: 'PRIVATE' }).where(and(eq(projectReleases.id, releaseId), eq(projectReleases.projectId, projectId), isNull(projectReleases.deletedAt))).returning({ id: projectReleases.id });
      if (!rows.length) throw notFound('release');
      await audit({ actorUserId: actor, action: 'release.delete', entityType: 'project_release', entityId: releaseId });
      await bust(p.slug);
    },
    async releaseRevisions(projectId, releaseId) {
      const [r] = await db.select({ id: projectReleases.id }).from(projectReleases).where(and(eq(projectReleases.id, releaseId), eq(projectReleases.projectId, projectId)));
      if (!r) throw notFound('release');
      return (await db.select().from(revisions).where(and(eq(revisions.entityType, 'project_release'), eq(revisions.entityId, releaseId))).orderBy(desc(revisions.createdAt), desc(revisions.revision)))
        .map((x) => ({ id: x.id, revision: x.revision, reason: x.reason, createdAt: x.createdAt.toISOString(), snapshot: x.snapshot }));
    },
    async restoreReleaseRevision(projectId, releaseId, revisionId, expectedRevision, actor) {
      const p = await project(projectId);
      const [current] = await db.select().from(projectReleases).where(and(eq(projectReleases.id, releaseId), eq(projectReleases.projectId, projectId), isNull(projectReleases.deletedAt)));
      if (!current) throw notFound('release');
      const [target] = await db.select().from(revisions).where(and(eq(revisions.id, revisionId), eq(revisions.entityType, 'project_release'), eq(revisions.entityId, releaseId)));
      if (!target) throw notFound('revision');
      const s = target.snapshot ?? {};
      await assertMedia(s.mediaIds ?? []);
      let rows;
      try {
        rows = await db.update(projectReleases).set({ version: s.version, releasedAt: new Date(s.releasedAt), title: s.title, featuresAdded: s.featuresAdded ?? [], designChanges: s.designChanges ?? [], improvements: s.improvements ?? [], bugFixes: s.bugFixes ?? [], reason: s.reason ?? '', mediaIds: s.mediaIds ?? [], visibility: s.visibility, revision: sql`${projectReleases.revision} + 1`, updatedAt: new Date() })
          .where(and(eq(projectReleases.id, releaseId), eq(projectReleases.revision, expectedRevision), isNull(projectReleases.deletedAt))).returning();
      } catch (e) { if (pgCode(e) === '23505') throw conflict('VERSION_TAKEN', 'This project already has a release with that version'); throw e; }
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Release was modified by someone else', { currentRevision: current.revision });
      await recordReleaseRevision(rows[0], actor, `restored revision ${target.revision}`);
      await audit({ actorUserId: actor, action: 'release.restore_revision', entityType: 'project_release', entityId: releaseId, metadata: { sourceRevision: target.revision } }); await bust(p.slug);
      return releaseView(rows[0], true);
    },
    async restoreDeletedRelease(projectId, releaseId, actor) {
      const p = await project(projectId);
      const [current] = await db.select().from(projectReleases).where(and(eq(projectReleases.id, releaseId), eq(projectReleases.projectId, projectId), sql`${projectReleases.deletedAt} is not null`));
      if (!current) throw notFound('deleted release');
      const [last] = await db.select().from(revisions).where(and(eq(revisions.entityType, 'project_release'), eq(revisions.entityId, releaseId))).orderBy(desc(revisions.createdAt), desc(revisions.revision)).limit(1);
      const s = last?.snapshot ?? {};
      await assertMedia(s.mediaIds ?? []);
      let rows;
      try {
        rows = await db.update(projectReleases).set({ deletedAt: null, visibility: s.visibility ?? 'PRIVATE', revision: sql`${projectReleases.revision} + 1`, updatedAt: new Date() })
          .where(and(eq(projectReleases.id, releaseId), eq(projectReleases.projectId, projectId), sql`${projectReleases.deletedAt} is not null`)).returning();
      } catch (e) { if (pgCode(e) === '23505') throw conflict('VERSION_TAKEN', 'Another active release already uses this version'); throw e; }
      if (!rows.length) throw conflict('RESTORE_CONFLICT', 'Release changed while it was being restored');
      await recordReleaseRevision(rows[0], actor, 'restored from trash');
      await audit({ actorUserId: actor, action: 'release.restore_deleted', entityType: 'project_release', entityId: releaseId }); await bust(p.slug);
      return releaseView(rows[0], true);
    },

    async listSections(projectId) {
      await project(projectId);
      return (await db.select().from(projectSections).where(eq(projectSections.projectId, projectId)).orderBy(asc(projectSections.position))).map((s) => sectionView(s, true));
    },
    async createSection(projectId, input, actor) {
      const p = await project(projectId);
      const block = await prepareBlock(input.blockType, input.data);
      const values = { ...input, data: block.data, schemaVersion: block.schemaVersion, body: input.blockType === 'rich_text' ? input.body : '' };
      const [row] = await db.transaction(async (tx) => {
        const [{ next, count }] = await tx.select({ count: sql`count(*)::int`, next: sql`coalesce(max(${projectSections.position}), -1) + 1` }).from(projectSections).where(eq(projectSections.projectId, projectId));
        if (Number(count) >= MAX_SECTIONS) throw new AppError(422, 'VALIDATION_FAILED', `A project can have at most ${MAX_SECTIONS} sections`, [{ path: 'heading', message: 'section limit reached' }]);
        return tx.insert(projectSections).values({ ...values, projectId, position: Number(next) }).returning();
      });
      await audit({ actorUserId: actor, action: 'section.create', entityType: 'project_section', entityId: row.id, metadata: { projectId } });
      await bust(p.slug);
      return sectionView(row, true);
    },
    async updateSection(projectId, sectionId, { expectedRevision, ...patch }, actor) {
      const p = await project(projectId);
      const [cur] = await db.select().from(projectSections).where(and(eq(projectSections.id, sectionId), eq(projectSections.projectId, projectId)));
      if (!cur) throw notFound('section');
      const set = { ...patch };
      if (patch.blockType !== undefined || patch.data !== undefined) {
        const type = patch.blockType ?? cur.blockType;
        const block = await prepareBlock(type, patch.data ?? (patch.blockType && patch.blockType !== cur.blockType ? {} : cur.data));
        set.blockType = type; set.data = block.data; set.schemaVersion = block.schemaVersion;
        if (type !== 'rich_text') set.body = '';
      }
      const rows = await db.update(projectSections).set({ ...set, revision: sql`${projectSections.revision} + 1`, updatedAt: new Date() })
        .where(and(eq(projectSections.id, sectionId), eq(projectSections.revision, expectedRevision))).returning();
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Section was modified by someone else', { currentRevision: cur.revision });
      await audit({ actorUserId: actor, action: 'section.update', entityType: 'project_section', entityId: sectionId, metadata: { fields: Object.keys(patch) } });
      await bust(p.slug);
      return sectionView(rows[0], true);
    },
    async removeSection(projectId, sectionId, actor) {
      const p = await project(projectId);
      const rows = await db.delete(projectSections).where(and(eq(projectSections.id, sectionId), eq(projectSections.projectId, projectId))).returning({ id: projectSections.id });
      if (!rows.length) throw notFound('section');
      await audit({ actorUserId: actor, action: 'section.delete', entityType: 'project_section', entityId: sectionId });
      await bust(p.slug);
    },
    async reorderSections(projectId, orderedIds, actor) {
      const p = await project(projectId);
      await db.transaction(async (tx) => {
        const rows = await tx.select({ id: projectSections.id }).from(projectSections).where(eq(projectSections.projectId, projectId)).for('update');
        const have = new Set(rows.map((r) => r.id));
        if (new Set(orderedIds).size !== orderedIds.length || orderedIds.length !== have.size || orderedIds.some((i) => !have.has(i))) {
          throw new AppError(422, 'VALIDATION_FAILED', 'orderedIds must list every section of this project exactly once', [{ path: 'orderedIds', message: 'must match existing sections' }]);
        }
        for (let i = 0; i < orderedIds.length; i++) await tx.update(projectSections).set({ position: i, updatedAt: new Date() }).where(eq(projectSections.id, orderedIds[i]));
      });
      await audit({ actorUserId: actor, action: 'section.reorder', entityType: 'project', entityId: projectId });
      await bust(p.slug);
      return svc.listSections(projectId);
    },
  };
  return svc;
}
