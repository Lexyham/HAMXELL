import { router } from '../../core/router.js';
import { parse, notFound, AppError, readJson, uuidParam } from '../../core/errors.js';
import { projectCreateSchema, projectUpdateSchema, graduateSchema, rollbackSchema, relatedSchema, featuredOrderSchema } from '../../../../shared/validation/project.js';
import sharp from 'sharp';
import { buildCardSvg } from '../seo/share-card.js';
import { rateLimit } from '../../middleware/security.js';
import { compareQuerySchema, publicProjectListQuerySchema, previewQuerySchema, slugParamSchema } from '../../../../shared/validation/admin.js';

export function publicProjectRoutes({ projects, ownerSession, hasGrant }) {
  const r = router();
  r.get('/projects', async (c) => {
    const data = await projects.listPublic(parse(publicProjectListQuerySchema, c.req.query()));
    c.header('Cache-Control', 'public, max-age=0, must-revalidate');
    return c.json({ data });
  });
  r.get('/compare', rateLimit({ name: 'compare', limit: 60, windowMs: 60_000 }), async (c) => {
    const { ids } = parse(compareQuerySchema, c.req.query());
    c.header('Cache-Control', 'private, no-store');
    return c.json({ data: await projects.compare(ids, { includeRestricted: await hasGrant(c) }) });
  });
  r.get('/projects-facets', async (c) => { c.header('Cache-Control', 'public, max-age=0, must-revalidate'); return c.json({ data: await projects.facets() }); });
  r.get('/projects/:slug', async (c) => {
    const res = await projects.getPublicBySlug(parse(slugParamSchema, c.req.param()).slug);
    if (!res) throw notFound('project');
    if (res.gone) throw new AppError(410, 'GONE', 'This project is no longer available');
    return c.json({ data: res });
  });
  r.get('/projects/:slug/card.png', async (c) => {
    const res = await projects.getPublicBySlug(parse(slugParamSchema, c.req.param()).slug);
    if (!res) throw notFound('project');
    if (res.gone) throw new AppError(410, 'GONE', 'This project is no longer available');
    const png = await sharp(Buffer.from(buildCardSvg(res.project))).png({ compressionLevel: 9 }).toBuffer();
    return c.body(png, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  });
  r.get('/preview/projects/:id', async (c) => {
    const { exp, sig } = parse(previewQuerySchema, c.req.query());
    const session = await ownerSession(c);
    if (!session) throw notFound('preview');
    const data = await projects.getPreview(uuidParam(c), exp, sig, session.id);
    c.header('Cache-Control', 'no-store'); c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.json({ data });
  });
  return r;
}

export function adminProjectRoutes({ projects }) {
  const r = router();
  const actor = (c) => c.get('auth').user.id;
  r.get('/projects', async (c) => c.json({ data: await projects.listAdmin() }));
  r.get('/projects/:id', async (c) => c.json({ data: await projects.getAdmin(uuidParam(c)) }));
  r.post('/projects', async (c) => c.json({ data: await projects.create(parse(projectCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.patch('/projects/:id', async (c) => c.json({ data: await projects.update(uuidParam(c), parse(projectUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/projects/:id', async (c) => { await projects.remove(uuidParam(c), actor(c)); return c.body(null, 204); });
  r.put('/projects-featured/order', async (c) => c.json({ data: await projects.setFeaturedOrder(parse(featuredOrderSchema, await readJson(c)).orderedIds, actor(c)) }));
  r.get('/projects-deleted', async (c) => c.json({ data: await projects.listDeleted() }));
  r.post('/projects/:id/restore-deleted', async (c) => c.json({ data: await projects.restoreDeleted(uuidParam(c), actor(c)) }));
  r.post('/projects/:id/archive', async (c) => c.json({ data: await projects.archive(uuidParam(c), parse(rollbackSchema, await readJson(c)).expectedVersion, actor(c)) }));
  r.post('/projects/:id/unarchive', async (c) => c.json({ data: await projects.unarchive(uuidParam(c), parse(rollbackSchema, await readJson(c)).expectedVersion, actor(c)) }));
  r.post('/projects/:id/graduate', async (c) => c.json({ data: await projects.graduate(uuidParam(c), parse(graduateSchema, await readJson(c)), actor(c)) }));
  r.post('/projects/:id/duplicate', async (c) => c.json({ data: await projects.duplicate(uuidParam(c), actor(c)) }, 201));
  r.get('/projects/:id/revisions', async (c) => c.json({ data: await projects.listRevisions(uuidParam(c)) }));
  r.post('/projects/:id/revisions/:revisionId/rollback', async (c) => c.json({ data: await projects.rollback(uuidParam(c), uuidParam(c, 'revisionId'), parse(rollbackSchema, await readJson(c)).expectedVersion, actor(c)) }));
  r.get('/projects/:id/related', async (c) => c.json({ data: { relatedIds: await projects.getRelatedIds(uuidParam(c)) } }));
  r.put('/projects/:id/related', async (c) => c.json({ data: await projects.setRelated(uuidParam(c), parse(relatedSchema, await readJson(c)).relatedIds, actor(c)) }));
  r.post('/projects/:id/preview-link', async (c) => { await projects.getAdmin(uuidParam(c)); return c.json({ data: projects.previewLink(uuidParam(c), c.get('auth').session.id) }); });
  return r;
}
