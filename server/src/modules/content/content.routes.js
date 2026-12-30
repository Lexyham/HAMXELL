import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { releaseCreateSchema, releaseUpdateSchema, sectionCreateSchema, sectionUpdateSchema, sectionOrderSchema, changelogQuerySchema, releaseRestoreSchema } from '../../../../shared/validation/content.js';

export function publicContentRoutes({ content }) {
  const r = router();
  r.get('/changelog', async (c) => {
    const data = await content.changelog(parse(changelogQuerySchema, c.req.query()));
    c.header('Cache-Control', 'public, max-age=0, must-revalidate');
    return c.json({ data });
  });
  return r;
}

export function adminContentRoutes({ content }) {
  const r = router();
  const actor = (c) => c.get('auth').user.id;
  r.get('/projects/:id/releases', async (c) => c.json({ data: await content.listReleases(uuidParam(c)) }));
  r.get('/projects/:id/releases/trash', async (c) => c.json({ data: await content.listDeletedReleases(uuidParam(c)) }));
  r.post('/projects/:id/releases', async (c) => c.json({ data: await content.createRelease(uuidParam(c), parse(releaseCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.patch('/projects/:id/releases/:releaseId', async (c) => c.json({ data: await content.updateRelease(uuidParam(c), uuidParam(c, 'releaseId'), parse(releaseUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/projects/:id/releases/:releaseId', async (c) => { await content.removeRelease(uuidParam(c), uuidParam(c, 'releaseId'), actor(c)); return c.body(null, 204); });
  r.get('/projects/:id/releases/:releaseId/revisions', async (c) => c.json({ data: await content.releaseRevisions(uuidParam(c), uuidParam(c, 'releaseId')) }));
  r.post('/projects/:id/releases/:releaseId/revisions/:revisionId/restore', async (c) => c.json({ data: await content.restoreReleaseRevision(uuidParam(c), uuidParam(c, 'releaseId'), uuidParam(c, 'revisionId'), parse(releaseRestoreSchema, await readJson(c)).expectedRevision, actor(c)) }));
  r.post('/projects/:id/releases/:releaseId/restore', async (c) => c.json({ data: await content.restoreDeletedRelease(uuidParam(c), uuidParam(c, 'releaseId'), actor(c)) }));

  r.get('/projects/:id/sections', async (c) => c.json({ data: await content.listSections(uuidParam(c)) }));
  r.post('/projects/:id/sections', async (c) => c.json({ data: await content.createSection(uuidParam(c), parse(sectionCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.put('/projects/:id/sections/order', async (c) => c.json({ data: await content.reorderSections(uuidParam(c), parse(sectionOrderSchema, await readJson(c)).orderedIds, actor(c)) }));
  r.patch('/projects/:id/sections/:sectionId', async (c) => c.json({ data: await content.updateSection(uuidParam(c), uuidParam(c, 'sectionId'), parse(sectionUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/projects/:id/sections/:sectionId', async (c) => { await content.removeSection(uuidParam(c), uuidParam(c, 'sectionId'), actor(c)); return c.body(null, 204); });
  return r;
}
