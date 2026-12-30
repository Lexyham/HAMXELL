import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { bodyLimit } from 'hono/body-limit';
import { rateLimit } from '../../middleware/security.js';
import { announcementCreateSchema, announcementUpdateSchema, notificationCreateSchema, notificationUpdateSchema, visitSchema, reactionSchema, reactionQuerySchema } from '../../../../shared/validation/engagement.js';
import { revisionRestoreSchema } from '../../../../shared/validation/cms.js';

export function publicEngagementRoutes({ engagement, hasGrant }) {
  const r = router(); const ua = (c) => c.req.header('user-agent') ?? '';
  r.get('/announcements', async (c) => { c.header('Cache-Control', 'public, max-age=0, must-revalidate'); return c.json({ data: await engagement.publicAnnouncements() }); });
  for (const kind of ['impression', 'click']) {
    r.post(`/announcements/:id/${kind}`, bodyLimit({ maxSize: 1024 }), rateLimit({ name: `ann-${kind}`, limit: 120, windowMs: 60_000 }), async (c) => {
      const { visitId } = parse(visitSchema, await readJson(c));
      await engagement.recordAnnouncement(kind, uuidParam(c), { visitId, userAgent: ua(c) });
      return c.body(null, 204);
    });
  }
  r.get('/notifications', async (c) => { c.header('Cache-Control', 'public, max-age=0, must-revalidate'); return c.json({ data: await engagement.publicNotifications() }); });
  r.get('/reactions', async (c) => {
    const q = parse(reactionQuerySchema, c.req.query()); c.header('Cache-Control', 'no-store');
    return c.json({ data: await engagement.reactionState({ ...q, userAgent: ua(c), includeRestricted: await hasGrant(c) }) });
  });
  r.post('/reactions', bodyLimit({ maxSize: 1024 }), rateLimit({ name: 'reaction', limit: 30, windowMs: 60_000 }), async (c) => {
    const body = parse(reactionSchema, await readJson(c)); c.header('Cache-Control', 'no-store');
    return c.json({ data: await engagement.toggleReaction({ ...body, userAgent: ua(c), includeRestricted: await hasGrant(c) }) });
  });
  return r;
}

export function adminEngagementRoutes({ engagement }) {
  const r = router(); const actor = (c) => c.get('auth').user.id;
  r.get('/announcements', async (c) => c.json({ data: await engagement.listAnnouncements() }));
  r.get('/announcements/:id/revisions', async (c) => c.json({ data: await engagement.announcementRevisions(uuidParam(c)) }));
  r.post('/announcements/:id/revisions/:revisionId/restore', async (c) => c.json({ data: await engagement.restoreAnnouncementRevision(uuidParam(c), uuidParam(c, 'revisionId'), parse(revisionRestoreSchema, await readJson(c)).expectedRevision, actor(c)) }));
  r.post('/announcements', async (c) => c.json({ data: await engagement.createAnnouncement(parse(announcementCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.patch('/announcements/:id', async (c) => c.json({ data: await engagement.updateAnnouncement(uuidParam(c), parse(announcementUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/announcements/:id', async (c) => { await engagement.removeAnnouncement(uuidParam(c), actor(c)); return c.body(null, 204); });
  r.get('/notifications', async (c) => c.json({ data: await engagement.listNotifications() }));
  r.get('/notifications/:id/revisions', async (c) => c.json({ data: await engagement.notificationRevisions(uuidParam(c)) }));
  r.post('/notifications/:id/revisions/:revisionId/restore', async (c) => c.json({ data: await engagement.restoreNotificationRevision(uuidParam(c), uuidParam(c, 'revisionId'), parse(revisionRestoreSchema, await readJson(c)).expectedRevision, actor(c)) }));
  r.post('/notifications', async (c) => c.json({ data: await engagement.createNotification(parse(notificationCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.patch('/notifications/:id', async (c) => c.json({ data: await engagement.updateNotification(uuidParam(c), parse(notificationUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/notifications/:id', async (c) => { await engagement.removeNotification(uuidParam(c), actor(c)); return c.body(null, 204); });
  return r;
}
