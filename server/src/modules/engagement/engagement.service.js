import { and, eq, isNull, or, lte, gte, desc, asc, sql, inArray } from 'drizzle-orm';
import { announcements, announcementImpressions, announcementClicks, notifications, entityReactions, projects, projectReleases, journalPosts, media, revisions } from '../../database/schema.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { announcementCreateSchema, notificationCreateSchema } from '../../../../shared/validation/engagement.js';

const REACTION_COLUMN = { THUMBS_UP: 'thumbsUpCount', FIRE: 'fireCount' };
const TABLES = { PROJECT: projects, JOURNAL_POST: journalPosts, PROJECT_RELEASE: projectReleases };
const bad = (path, message) => new AppError(422, 'VALIDATION_FAILED', 'Request validation failed', [{ path, message }]);

export function createEngagementService({ db, cache, audit, analytics }) {
  const now = () => new Date();
  const schedule = (t) => and(or(isNull(t.startsAt), lte(t.startsAt, now())), or(isNull(t.expiresAt), gte(t.expiresAt, now())));

  const annAdminView = (a, stats = { impressions: 0, clicks: 0 }) => ({
    id: a.id, caption: a.caption, description: a.description, thumbnailMediaId: a.thumbnailMediaId, projectId: a.projectId, destinationUrl: a.destinationUrl,
    isActive: a.isActive, priority: a.priority, rotationOrder: a.rotationOrder, displaySeconds: a.displaySeconds, maxImpressionsPerSession: a.maxImpressionsPerSession,
    startsAt: a.startsAt?.toISOString() ?? null, expiresAt: a.expiresAt?.toISOString() ?? null, revision: a.revision,
    impressions: stats.impressions, clicks: stats.clicks, clickThroughRate: stats.impressions ? Math.round((stats.clicks / stats.impressions) * 1000) / 10 : null,
  });
  const noteView = (n) => ({ id: n.id, title: n.title, body: n.body, severity: n.severity, display: n.display, destinationUrl: n.destinationUrl, isActive: n.isActive, isPaused: n.isPaused,
    startsAt: n.startsAt?.toISOString() ?? null, expiresAt: n.expiresAt?.toISOString() ?? null, revision: n.revision, createdAt: n.createdAt.toISOString() });

  async function assertProjectDestination(projectId) {
    if (!projectId) return;
    const [p] = await db.select({ s: projects.publicationStatus }).from(projects).where(and(eq(projects.id, projectId), isNull(projects.deletedAt)));
    if (!p || !['PUBLISHED', 'RESTRICTED'].includes(p.s)) throw bad('projectId', 'must be a published or restricted project');
  }
  async function assertThumb(id) {
    if (!id) return;
    const [m] = await db.select({ id: media.id, kind: media.kind, processingStatus: media.processingStatus }).from(media)
      .where(and(eq(media.id, id), isNull(media.deletedAt), eq(media.isPrivate, false)));
    if (!m || m.kind !== 'IMAGE' || m.processingStatus !== 'READY') throw bad('thumbnailMediaId', 'thumbnail must be a ready, public image');
  }
  function checkAnnouncement(v) {
    if (!!v.projectId === !!v.destinationUrl) throw bad('projectId', 'set exactly one of projectId or destinationUrl');
    if (v.startsAt && v.expiresAt && v.expiresAt <= v.startsAt) throw bad('expiresAt', 'must be after startsAt');
  }
  const stat = async (ids) => {
    if (!ids.length) return new Map();
    const imp = await db.select({ id: announcementImpressions.announcementId, n: sql`count(*)::int` }).from(announcementImpressions).where(inArray(announcementImpressions.announcementId, ids)).groupBy(announcementImpressions.announcementId);
    const clk = await db.select({ id: announcementClicks.announcementId, n: sql`count(*)::int` }).from(announcementClicks).where(inArray(announcementClicks.announcementId, ids)).groupBy(announcementClicks.announcementId);
    const m = new Map(ids.map((id) => [id, { impressions: 0, clicks: 0 }]));
    imp.forEach((r) => { m.get(r.id).impressions = r.n; }); clk.forEach((r) => { m.get(r.id).clicks = r.n; });
    return m;
  };
  const bust = () => cache.invalidate(['announcements', 'notifications']);
  const announcementSnapshot = (a) => ({ caption: a.caption, description: a.description, thumbnailMediaId: a.thumbnailMediaId, projectId: a.projectId, destinationUrl: a.destinationUrl, isActive: a.isActive, priority: a.priority, rotationOrder: a.rotationOrder, displaySeconds: a.displaySeconds, maxImpressionsPerSession: a.maxImpressionsPerSession, startsAt: a.startsAt?.toISOString() ?? null, expiresAt: a.expiresAt?.toISOString() ?? null });
  const notificationSnapshot = (n) => ({ title: n.title, body: n.body, severity: n.severity, display: n.display, destinationUrl: n.destinationUrl, isActive: n.isActive, isPaused: n.isPaused, startsAt: n.startsAt?.toISOString() ?? null, expiresAt: n.expiresAt?.toISOString() ?? null });
  async function recordRevision(type, row, actor, reason = '', executor = db) {
    await executor.insert(revisions).values({ entityType: type, entityId: row.id, revision: row.revision, snapshot: type === 'announcement' ? announcementSnapshot(row) : notificationSnapshot(row), reason, actorUserId: actor ?? null });
  }
  const revisionView = (r) => ({ id: r.id, revision: r.revision, reason: r.reason, actorUserId: r.actorUserId, createdAt: r.createdAt.toISOString(), snapshot: r.snapshot });

  const svc = {
    async publicAnnouncements() {
      return cache.remember('announcements:public', ['announcements', 'projects'], async () => {
        const rows = await db.select({ a: announcements, slug: projects.slug, pub: projects.publicationStatus, life: projects.lifecycleStatus, pdel: projects.deletedAt })
          .from(announcements).leftJoin(projects, eq(projects.id, announcements.projectId))
          .where(and(eq(announcements.isActive, true), isNull(announcements.deletedAt), schedule(announcements)))
          .orderBy(desc(announcements.priority), asc(announcements.rotationOrder), asc(announcements.createdAt)).limit(30);
        const items = [];
        for (const { a, slug, pub, life, pdel } of rows) {
          let href; let restricted = false;
          if (a.projectId) {
            if (!slug || pdel || life === 'ARCHIVED') continue;
            if (pub === 'PUBLISHED') href = `/projects/${slug}`;
            else if (pub === 'RESTRICTED') { restricted = true; href = `/restricted?next=${encodeURIComponent(`/projects/${slug}`)}`; }
            else continue;
          } else href = a.destinationUrl;
          items.push({ id: a.id, caption: a.caption, description: restricted ? '' : a.description, thumbnailUrl: restricted || !a.thumbnailMediaId ? null : `/media/${a.thumbnailMediaId}`,
            href, isRestricted: restricted, displaySeconds: a.displaySeconds, maxImpressionsPerSession: a.maxImpressionsPerSession });
        }
        return items;
      });
    },
    async recordAnnouncement(kind, id, { visitId, userAgent }) {
      const [a] = await db.select({ id: announcements.id }).from(announcements).where(and(eq(announcements.id, id), eq(announcements.isActive, true), isNull(announcements.deletedAt), schedule(announcements)));
      if (!a) return false;
      const { day, hash } = analytics.sessionHash(visitId, userAgent);
      const table = kind === 'impression' ? announcementImpressions : announcementClicks;
      await db.insert(table).values({ announcementId: id, sessionHash: hash, day });
      return true;
    },
    async impressionsInSession(id, { visitId, userAgent }) {
      const { day, hash } = analytics.sessionHash(visitId, userAgent);
      const [r] = await db.select({ n: sql`count(*)::int` }).from(announcementImpressions).where(and(eq(announcementImpressions.announcementId, id), eq(announcementImpressions.sessionHash, hash), eq(announcementImpressions.day, day)));
      return r.n;
    },

    async listAnnouncements() {
      const rows = await db.select().from(announcements).where(isNull(announcements.deletedAt)).orderBy(desc(announcements.priority), asc(announcements.rotationOrder), desc(announcements.createdAt));
      const s = await stat(rows.map((r) => r.id)); return rows.map((r) => annAdminView(r, s.get(r.id)));
    },
    async createAnnouncement(input, actor) {
      checkAnnouncement({ ...input, startsAt: input.startsAt && new Date(input.startsAt), expiresAt: input.expiresAt && new Date(input.expiresAt) });
      await assertProjectDestination(input.projectId); await assertThumb(input.thumbnailMediaId);
      const a = await db.transaction(async (tx) => {
        const [row] = await tx.insert(announcements).values({ ...input, startsAt: input.startsAt ? new Date(input.startsAt) : null, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }).returning();
        await recordRevision('announcement', row, actor, 'created', tx); return row;
      });
      await audit({ actorUserId: actor, action: 'announcement.create', entityType: 'announcement', entityId: a.id }); await bust();
      return annAdminView(a);
    },
    async updateAnnouncement(id, { expectedRevision, ...patch }, actor) {
      const [cur] = await db.select().from(announcements).where(and(eq(announcements.id, id), isNull(announcements.deletedAt))); if (!cur) throw notFound('announcement');
      const set = { ...patch };
      if ('startsAt' in patch) set.startsAt = patch.startsAt ? new Date(patch.startsAt) : null;
      if ('expiresAt' in patch) set.expiresAt = patch.expiresAt ? new Date(patch.expiresAt) : null;
      checkAnnouncement({ ...cur, ...set });
      if ('projectId' in patch) await assertProjectDestination(patch.projectId);
      if ('thumbnailMediaId' in patch) await assertThumb(patch.thumbnailMediaId);
      const rows = await db.transaction(async (tx) => {
        const updated = await tx.update(announcements).set({ ...set, revision: sql`${announcements.revision} + 1`, updatedAt: now() }).where(and(eq(announcements.id, id), eq(announcements.revision, expectedRevision), isNull(announcements.deletedAt))).returning();
        if (updated.length) await recordRevision('announcement', updated[0], actor, 'updated', tx);
        return updated;
      });
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Announcement was modified by someone else', { currentRevision: cur.revision });
      await audit({ actorUserId: actor, action: 'announcement.update', entityType: 'announcement', entityId: id, metadata: { fields: Object.keys(patch) } }); await bust();
      return annAdminView(rows[0], (await stat([id])).get(id));
    },
    async announcementRevisions(id) {
      const [current] = await db.select({ id: announcements.id }).from(announcements).where(eq(announcements.id, id));
      if (!current) throw notFound('announcement');
      return (await db.select().from(revisions).where(and(eq(revisions.entityType, 'announcement'), eq(revisions.entityId, id))).orderBy(desc(revisions.createdAt), desc(revisions.revision))).map(revisionView);
    },
    async restoreAnnouncementRevision(id, revisionId, expectedRevision, actor) {
      const [current] = await db.select().from(announcements).where(and(eq(announcements.id, id), isNull(announcements.deletedAt)));
      if (!current) throw notFound('announcement');
      const [target] = await db.select().from(revisions).where(and(eq(revisions.id, revisionId), eq(revisions.entityType, 'announcement'), eq(revisions.entityId, id)));
      if (!target) throw notFound('revision');
      const parsed = announcementCreateSchema.safeParse(target.snapshot ?? {});
      if (!parsed.success) throw new AppError(422, 'INVALID_REVISION', 'This announcement revision is invalid');
      const restored = { ...parsed.data, startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : null, expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null };
      checkAnnouncement(restored); await assertProjectDestination(restored.projectId); await assertThumb(restored.thumbnailMediaId);
      const rows = await db.transaction(async (tx) => {
        const updated = await tx.update(announcements).set({ ...restored, revision: sql`${announcements.revision} + 1`, updatedAt: now() })
          .where(and(eq(announcements.id, id), eq(announcements.revision, expectedRevision), isNull(announcements.deletedAt))).returning();
        if (updated.length) await recordRevision('announcement', updated[0], actor, `restored revision ${target.revision}`, tx);
        return updated;
      });
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Announcement was modified by someone else', { currentRevision: current.revision });
      await audit({ actorUserId: actor, action: 'announcement.restore_revision', entityType: 'announcement', entityId: id, metadata: { sourceRevision: target.revision } }); await bust();
      return annAdminView(rows[0], (await stat([id])).get(id));
    },
    async removeAnnouncement(id, actor) {
      const rows = await db.update(announcements).set({ deletedAt: now(), isActive: false }).where(and(eq(announcements.id, id), isNull(announcements.deletedAt))).returning({ id: announcements.id });
      if (!rows.length) throw notFound('announcement');
      await audit({ actorUserId: actor, action: 'announcement.delete', entityType: 'announcement', entityId: id }); await bust();
    },

    async publicNotifications() {
      return cache.remember('notifications:public', ['notifications'], async () => {
        const rows = await db.select().from(notifications).where(and(eq(notifications.isActive, true), eq(notifications.isPaused, false), isNull(notifications.deletedAt), schedule(notifications))).orderBy(desc(notifications.createdAt)).limit(20);
        return rows.map((n) => ({ id: n.id, title: n.title, body: n.body, severity: n.severity, display: n.display, destinationUrl: n.destinationUrl, publishedAt: n.createdAt.toISOString() }));
      });
    },
    async listNotifications() { return (await db.select().from(notifications).where(isNull(notifications.deletedAt)).orderBy(desc(notifications.createdAt)).limit(100)).map(noteView); },
    async createNotification(input, actor) {
      const n = await db.transaction(async (tx) => {
        const [row] = await tx.insert(notifications).values({ ...input, startsAt: input.startsAt ? new Date(input.startsAt) : null, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }).returning();
        await recordRevision('notification', row, actor, 'created', tx); return row;
      });
      await audit({ actorUserId: actor, action: 'notification.create', entityType: 'notification', entityId: n.id }); await bust();
      return noteView(n);
    },
    async updateNotification(id, { expectedRevision, ...patch }, actor) {
      const [cur] = await db.select().from(notifications).where(and(eq(notifications.id, id), isNull(notifications.deletedAt))); if (!cur) throw notFound('notification');
      const set = { ...patch };
      if ('startsAt' in patch) set.startsAt = patch.startsAt ? new Date(patch.startsAt) : null;
      if ('expiresAt' in patch) set.expiresAt = patch.expiresAt ? new Date(patch.expiresAt) : null;
      const merged = { ...cur, ...set }; if (merged.startsAt && merged.expiresAt && merged.expiresAt <= merged.startsAt) throw bad('expiresAt', 'must be after startsAt');
      const rows = await db.transaction(async (tx) => {
        const updated = await tx.update(notifications).set({ ...set, revision: sql`${notifications.revision} + 1`, updatedAt: now() }).where(and(eq(notifications.id, id), eq(notifications.revision, expectedRevision), isNull(notifications.deletedAt))).returning();
        if (updated.length) await recordRevision('notification', updated[0], actor, 'updated', tx);
        return updated;
      });
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Notification was modified by someone else', { currentRevision: cur.revision });
      await audit({ actorUserId: actor, action: 'notification.update', entityType: 'notification', entityId: id, metadata: { fields: Object.keys(patch) } }); await bust();
      return noteView(rows[0]);
    },
    async notificationRevisions(id) {
      const [current] = await db.select({ id: notifications.id }).from(notifications).where(eq(notifications.id, id));
      if (!current) throw notFound('notification');
      return (await db.select().from(revisions).where(and(eq(revisions.entityType, 'notification'), eq(revisions.entityId, id))).orderBy(desc(revisions.createdAt), desc(revisions.revision))).map(revisionView);
    },
    async restoreNotificationRevision(id, revisionId, expectedRevision, actor) {
      const [current] = await db.select().from(notifications).where(and(eq(notifications.id, id), isNull(notifications.deletedAt)));
      if (!current) throw notFound('notification');
      const [target] = await db.select().from(revisions).where(and(eq(revisions.id, revisionId), eq(revisions.entityType, 'notification'), eq(revisions.entityId, id)));
      if (!target) throw notFound('revision');
      const parsed = notificationCreateSchema.safeParse(target.snapshot ?? {});
      if (!parsed.success) throw new AppError(422, 'INVALID_REVISION', 'This notification revision is invalid');
      const restored = { ...parsed.data, startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : null, expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null };
      const rows = await db.transaction(async (tx) => {
        const updated = await tx.update(notifications).set({ ...restored, revision: sql`${notifications.revision} + 1`, updatedAt: now() })
          .where(and(eq(notifications.id, id), eq(notifications.revision, expectedRevision), isNull(notifications.deletedAt))).returning();
        if (updated.length) await recordRevision('notification', updated[0], actor, `restored revision ${target.revision}`, tx);
        return updated;
      });
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Notification was modified by someone else', { currentRevision: current.revision });
      await audit({ actorUserId: actor, action: 'notification.restore_revision', entityType: 'notification', entityId: id, metadata: { sourceRevision: target.revision } }); await bust();
      return noteView(rows[0]);
    },
    async removeNotification(id, actor) {
      const rows = await db.update(notifications).set({ deletedAt: now(), isActive: false }).where(and(eq(notifications.id, id), isNull(notifications.deletedAt))).returning({ id: notifications.id });
      if (!rows.length) throw notFound('notification');
      await audit({ actorUserId: actor, action: 'notification.delete', entityType: 'notification', entityId: id }); await bust();
    },

    async targetVisible(type, id, { includeRestricted }) {
      if (type === 'PROJECT') {
        const [p] = await db.select({ s: projects.publicationStatus }).from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
        return !!p && (['PUBLISHED', 'UNLISTED'].includes(p.s) || (p.s === 'RESTRICTED' && includeRestricted));
      }
      if (type === 'JOURNAL_POST') {
        const [j] = await db.select({ s: journalPosts.publicationStatus, live: journalPosts.isPublished }).from(journalPosts).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt)));
        return !!j && (j.live || j.s === 'UNLISTED' || (j.s === 'RESTRICTED' && includeRestricted));
      }
      const [r] = await db.select({ s: projects.publicationStatus }).from(projectReleases).innerJoin(projects, eq(projects.id, projectReleases.projectId))
        .where(and(eq(projectReleases.id, id), isNull(projectReleases.deletedAt), isNull(projects.deletedAt), inArray(projectReleases.visibility, ['PROJECT_PAGE', 'PUBLIC_CHANGELOG'])));
      return !!r && (['PUBLISHED', 'UNLISTED'].includes(r.s) || (r.s === 'RESTRICTED' && includeRestricted));
    },
    async reactionCounts(type, id) {
      const T = TABLES[type]; const [r] = await db.select({ up: T.thumbsUpCount, fire: T.fireCount }).from(T).where(eq(T.id, id));
      return r ? { thumbsUp: r.up, fire: r.fire } : null;
    },
    async reactionState({ targetType, targetId, visitId, userAgent, includeRestricted }) {
      if (!(await svc.targetVisible(targetType, targetId, { includeRestricted }))) throw notFound('target');
      const counts = await svc.reactionCounts(targetType, targetId);
      let mine = { THUMBS_UP: false, FIRE: false };
      if (visitId) {
        const { hash } = analytics.sessionHash(visitId, userAgent);
        const rows = await db.select({ t: entityReactions.reactionType }).from(entityReactions).where(and(eq(entityReactions.targetType, targetType), eq(entityReactions.targetId, targetId), eq(entityReactions.sessionHash, hash)));
        for (const r of rows) mine[r.t] = true;
      }
      return { counts, mine };
    },
    async toggleReaction({ targetType, targetId, reactionType, visitId, userAgent, includeRestricted }) {
      if (!(await svc.targetVisible(targetType, targetId, { includeRestricted }))) throw notFound('target');
      const { day, hash } = analytics.sessionHash(visitId, userAgent);
      const T = TABLES[targetType]; const col = T[REACTION_COLUMN[reactionType]];
      const active = await db.transaction(async (tx) => {
        const del = await tx.delete(entityReactions).where(and(eq(entityReactions.targetType, targetType), eq(entityReactions.targetId, targetId), eq(entityReactions.reactionType, reactionType), eq(entityReactions.sessionHash, hash))).returning({ id: entityReactions.id });
        if (del.length) { await tx.update(T).set({ [REACTION_COLUMN[reactionType]]: sql`greatest(${col} - 1, 0)` }).where(eq(T.id, targetId)); return false; }
        // A concurrent duplicate (double tap, two tabs) loses on the unique index and must not count twice.
        const added = await tx.insert(entityReactions).values({ targetType, targetId, reactionType, sessionHash: hash, day }).onConflictDoNothing().returning({ id: entityReactions.id });
        if (!added.length) return true;
        await tx.update(T).set({ [REACTION_COLUMN[reactionType]]: sql`${col} + 1` }).where(eq(T.id, targetId));
        return true;
      });
      await cache.invalidate(['projects', 'changelog', 'journal']);
      return { active, counts: await svc.reactionCounts(targetType, targetId) };
    },
  };
  return svc;
}
