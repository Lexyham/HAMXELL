import { router } from '../../core/router.js';
import { parse, readJson, uuidParam, notFound } from '../../core/errors.js';
import { previewQuerySchema } from '../../../../shared/validation/admin.js';
import { rateLimit } from '../../middleware/security.js';
import { journalCreateSchema, journalUpdateSchema, journalQuerySchema, journalAdminQuerySchema, pageSchema, pageKeySchema, capabilityCreateSchema, capabilityUpdateSchema,
  settingKeySchema, settingWriteSchema, settingPreviewSchema, settingRollbackSchema, emailProviderSchema, githubTokenSchema, replySchema, templateSchema, templateUpdateSchema, revisionRestoreSchema } from '../../../../shared/validation/cms.js';
import { slugParamSchema } from '../../../../shared/validation/admin.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function publicCmsRoutes({ cms, ownerSession }) {
  const r = router();
  r.get('/journal', async (c) => { c.header('Cache-Control', 'public, max-age=0, must-revalidate'); return c.json({ data: await cms.journalList(parse(journalQuerySchema, c.req.query())) }); });
  r.get('/journal/:slug', async (c) => { const p = await cms.journalGet(parse(slugParamSchema, c.req.param()).slug); if (!p) throw notFound('post'); return c.json({ data: p }); });
  r.get('/preview/journal/:id', async (c) => {
    const { exp, sig } = parse(previewQuerySchema, c.req.query());
    const session = await ownerSession(c);
    if (!session) throw notFound('preview');
    const data = await cms.journalPreview(uuidParam(c), exp, sig, session.id);
    c.header('Cache-Control', 'no-store'); c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.json({ data });
  });
  r.get('/pages/:key', async (c) => { const p = await cms.pageGet(parse(pageKeySchema, c.req.param()).key); if (!p) throw notFound('page'); return c.json({ data: p }); });
  r.get('/capabilities', async (c) => c.json({ data: await cms.capabilitiesPublic() }));
  r.get('/site', async (c) => { c.header('Cache-Control', 'public, max-age=0, must-revalidate'); return c.json({ data: await cms.publicSite() }); });
  r.get('/preview/site', async (c) => { const session = await ownerSession(c); if (!session) throw notFound('preview'); const data = await cms.sitePreview(c.req.query('token'), session.id); c.header('Cache-Control', 'no-store'); c.header('X-Robots-Tag', 'noindex, nofollow'); return c.json({ data }); });
  return r;
}

import { buildJsonFeed } from './jsonfeed.js';

export function feedRoutes({ cms, content, config }) {
  const r = router();
  const origin = (c) => config.NODE_ENV === 'development' ? new URL(c.req.url).origin : config.PUBLIC_ORIGIN;
  const feed = (base, title, link, items, description = title) => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(title)}</title><link>${esc(base + link)}</link><description>${esc(description)}</description>\n${items.map((i) => `<item><title>${esc(i.title)}</title><link>${esc(base + i.link)}</link><guid isPermaLink="${!i.guid}">${esc(i.guid ?? base + i.link)}</guid><pubDate>${new Date(i.date).toUTCString()}</pubDate><description>${esc(i.text)}</description></item>`).join('\n')}\n</channel></rss>\n`;
  const xml = (c, body) => c.body(body, 200, { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  r.get('/journal/rss.xml', async (c) => {
    const items = (await cms.journalFeed()).map((j) => ({ title: j.title, link: `/journal/${j.slug}`, date: j.publishedAt, text: j.excerpt }));
    const description = items.length ? 'Recent posts from the HAMXELL Journal.' : 'No journal posts have been published yet.';
    return xml(c, feed(origin(c), 'HAMXELL Journal', '/journal', items, description));
  });
  const json = (c, body) => c.body(JSON.stringify(body), 200, { 'Content-Type': 'application/feed+json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  const journalItems = async () => (await cms.journalFeed()).map((j) => ({ title: j.title, link: `/journal/${j.slug}`, date: j.publishedAt, text: j.excerpt }));
  // Restricted entries carry only a label, a date and the gate link. The guid keeps readers from merging them.
  const changelogItems = async () => (await content.changelog({ limit: 30 })).items.map((i) => (i.restricted
    ? { title: `[Restricted] ${i.label}`, link: i.gateUrl, guid: `urn:hamxell:restricted:${i.key}`, date: i.releasedAt, text: 'Details are in the restricted collection, which requires an acknowledgment.' }
    : { title: `${i.project.name} ${i.version}: ${i.title}`, link: `/projects/${i.project.slug}#release-${i.id}`, date: i.releasedAt, text: i.reason || [...i.featuresAdded, ...i.improvements, ...i.bugFixes].slice(0, 3).join('; ') }));
  r.get('/changelog/rss.xml', async (c) => xml(c, feed(origin(c), 'HAMXELL Changelog', '/changelog', await changelogItems())));
  r.get('/journal/feed.json', async (c) => json(c, buildJsonFeed({ title: 'HAMXELL Journal', origin: origin(c), path: '/journal', feedPath: '/journal/feed.json', items: await journalItems() })));
  r.get('/changelog/feed.json', async (c) => json(c, buildJsonFeed({ title: 'HAMXELL Changelog', origin: origin(c), path: '/changelog', feedPath: '/changelog/feed.json', items: await changelogItems() })));
  return r;
}

export function adminCmsRoutes({ cms, email }) {
  const r = router(); const actor = (c) => c.get('auth').user.id;
  r.get('/journal', async (c) => c.json({ data: await cms.journalAdminList(parse(journalAdminQuerySchema, c.req.query())) }));
  r.post('/journal', async (c) => c.json({ data: await cms.journalCreate(parse(journalCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.get('/journal/trash', async (c) => c.json({ data: await cms.journalTrashList() }));
  r.get('/journal/:id', async (c) => c.json({ data: await cms.journalAdminGet(uuidParam(c)) }));
  r.patch('/journal/:id', async (c) => c.json({ data: await cms.journalUpdate(uuidParam(c), parse(journalUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/journal/:id', async (c) => { await cms.journalDelete(uuidParam(c), actor(c)); return c.body(null, 204); });
  r.post('/journal/:id/restore', async (c) => c.json({ data: await cms.journalRestoreDeleted(uuidParam(c), actor(c)) }));
  r.post('/journal/:id/preview-link', async (c) => { const id = uuidParam(c); await cms.journalAdminGet(id); return c.json({ data: cms.journalPreviewLink(id, c.get('auth').session.id) }); });
  r.get('/journal/:id/revisions', async (c) => c.json({ data: await cms.journalRevisions(uuidParam(c)) }));
  r.post('/journal/:id/revisions/:revisionId/restore', async (c) => c.json({ data: await cms.journalRestoreRevision(uuidParam(c), uuidParam(c, 'revisionId'), parse(revisionRestoreSchema, await readJson(c)).expectedRevision, actor(c)) }));

  r.get('/pages', async (c) => c.json({ data: await cms.pageAdminList() }));
  r.get('/pages/:key/revisions', async (c) => c.json({ data: await cms.pageRevisions(parse(pageKeySchema, c.req.param()).key) }));
  r.post('/pages/:key/revisions/:revisionId/restore', async (c) => c.json({ data: await cms.pageRestoreRevision(parse(pageKeySchema, c.req.param()).key, uuidParam(c, 'revisionId'), parse(revisionRestoreSchema, await readJson(c)).expectedRevision, actor(c)) }));
  r.put('/pages/:key', async (c) => c.json({ data: await cms.pageUpsert(parse(pageKeySchema, c.req.param()).key, parse(pageSchema, await readJson(c)), actor(c)) }));

  r.get('/capabilities', async (c) => c.json({ data: await cms.capabilitiesAdmin() }));
  r.post('/capabilities', async (c) => c.json({ data: await cms.capabilityCreate(parse(capabilityCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.patch('/capabilities/:id', async (c) => c.json({ data: await cms.capabilityUpdate(uuidParam(c), parse(capabilityUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/capabilities/:id', async (c) => { await cms.capabilityDelete(uuidParam(c), actor(c)); return c.body(null, 204); });

  r.get('/settings', async (c) => c.json({ data: await cms.settingsAdmin() }));
  r.post('/settings/preview-link', async (c) => c.json({ data: await cms.sitePreviewLink(parse(settingPreviewSchema, await readJson(c)).settings, c.get('auth').session.id) }));
  r.put('/settings/integrations/email', rateLimit({ name: 'secret-write', limit: 10, windowMs: 15 * 60_000 }), async (c) => c.json({ data: await email.configure(parse(emailProviderSchema, await readJson(c)), actor(c)) }));
  r.delete('/settings/integrations/email', async (c) => { await cms.secretClear('integration.email', actor(c)); return c.body(null, 204); });
  r.put('/settings/integrations/github', rateLimit({ name: 'secret-write', limit: 10, windowMs: 15 * 60_000 }), async (c) => {
    await cms.secretSet('integration.github', { public: {}, secret: { token: parse(githubTokenSchema, await readJson(c)).token } }, actor(c)); return c.json({ data: { configured: true } });
  });
  r.delete('/settings/integrations/github', async (c) => { await cms.secretClear('integration.github', actor(c)); return c.body(null, 204); });
  r.put('/settings/:key', async (c) => c.json({ data: await cms.settingWrite(parse(settingKeySchema, c.req.param()).key, parse(settingWriteSchema, await readJson(c)).value, actor(c)) }));
  r.get('/settings/:key/snapshots', async (c) => c.json({ data: await cms.settingSnapshots(parse(settingKeySchema, c.req.param()).key) }));
  r.post('/settings/:key/rollback', async (c) => c.json({ data: await cms.settingRollback(parse(settingKeySchema, c.req.param()).key, parse(settingRollbackSchema, await readJson(c)).snapshotId, actor(c)) }));

  r.get('/email-templates', async (c) => c.json({ data: await email.listTemplates() }));
  r.post('/email-templates', async (c) => c.json({ data: await email.createTemplate(parse(templateSchema, await readJson(c))) }, 201));
  r.patch('/email-templates/:id', async (c) => c.json({ data: await email.updateTemplate(uuidParam(c), parse(templateUpdateSchema, await readJson(c))) }));
  r.delete('/email-templates/:id', async (c) => { await email.deleteTemplate(uuidParam(c)); return c.body(null, 204); });
  r.get('/email-templates/:id/render/:inquiryId', async (c) => c.json({ data: await email.renderTemplate(uuidParam(c), uuidParam(c, 'inquiryId')) }));
  r.get('/inquiries/:id/replies', async (c) => c.json({ data: await email.replies(uuidParam(c)) }));
  r.post('/inquiries/:id/replies', rateLimit({ name: 'email-send', limit: 30, windowMs: 15 * 60_000 }), async (c) => c.json({ data: await email.send(uuidParam(c), parse(replySchema, await readJson(c)), actor(c)) }, 201));
  return r;
}
