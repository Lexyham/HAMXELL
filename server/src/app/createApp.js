import { COOKIE as SESSION_COOKIE } from '../modules/auth/auth.routes.js';
import { router } from '../core/router.js';
import { bodyLimit } from 'hono/body-limit';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditLogs, users } from '../database/schema.js';
import { eq } from 'drizzle-orm';
import { errorHandler, parse, AppError, readJson, uuidParam } from '../core/errors.js';
import { securityHeaders, rateLimit, clientIp } from '../middleware/security.js';
import { webGateway, isApiPath } from './webGateway.js';
import { createAuthService } from '../modules/auth/auth.service.js';
import { authRoutes, requireAdmin } from '../modules/auth/auth.routes.js';
import { createPasswordResetService } from '../modules/auth/passwordReset.service.js';
import { createTaxonomyService } from '../modules/taxonomy/taxonomy.service.js';
import { taxonomyRoutes, publicTaxonomyRoutes } from '../modules/taxonomy/taxonomy.routes.js';
import { createRedirectsService } from '../modules/redirects/redirects.service.js';
import { redirectRoutes, redirectHandler } from '../modules/redirects/redirects.routes.js';
import { createProjectsService } from '../modules/projects/projects.service.js';
import { publicProjectRoutes, adminProjectRoutes } from '../modules/projects/projects.routes.js';
import { createContentService } from '../modules/content/content.service.js';
import { publicContentRoutes, adminContentRoutes } from '../modules/content/content.routes.js';
import { createImportsService } from '../modules/imports/imports.service.js';
import { importRoutes } from '../modules/imports/imports.routes.js';
import { createAiService } from '../modules/ai/ai.service.js';
import { aiRoutes } from '../modules/ai/ai.routes.js';
import { createEngagementService } from '../modules/engagement/engagement.service.js';
import { publicEngagementRoutes, adminEngagementRoutes } from '../modules/engagement/engagement.routes.js';
import { createJobsService } from '../modules/jobs/jobs.service.js';
import { registerVaultReminderJobs } from '../modules/vault/vault-reminders.js';
import { draftRoutes } from '../modules/drafts/drafts.routes.js';
import { purgeExpired } from '../modules/jobs/retention.js';
import { rollupDays } from '../modules/analytics/rollup.js';
import { createCmsService } from '../modules/cms/cms.service.js';
import { publicCmsRoutes, adminCmsRoutes, feedRoutes } from '../modules/cms/cms.routes.js';
import { createEmailService } from '../modules/email/email.service.js';
import { createInboundService, FOLLOW_UP_JOB } from '../modules/inbound/inbound.service.js';
import { inboundWebhookRoutes, adminInboundRoutes } from '../modules/inbound/inbound.routes.js';
import { createMediaService, MAX_UPLOAD_BYTES } from '../modules/media/media.service.js';
import { createVideoTools } from '../modules/media/video.js';
import { attachmentDisposition } from '../modules/media/validators.js';
import { createAlerts } from '../modules/alerts/alerts.js';
import { createScanner, createClamAv } from '../modules/inquiries/scanner.js';
import { byteResponse } from '../modules/media/range.js';
import { createVaultService } from '../modules/vault/vault.service.js';
import { vaultRoutes } from '../modules/vault/vault.routes.js';
import { createInquiriesService } from '../modules/inquiries/inquiries.service.js';
import { createAnalyticsService, EVENT_TYPES } from '../modules/analytics/analytics.service.js';
import { reconcileReactionCounters } from '../modules/analytics/reactions.js';
import { VITAL_METRICS } from '../modules/analytics/vitals.js';
import { verifyTurnstile, turnstileEnabled } from '../modules/inquiries/turnstile.js';
import { inquirySchema } from '../../../shared/validation/project.js';
import { reportQuerySchema } from '../../../shared/validation/cms.js';
import { TRAFFIC_SOURCES } from '../../../shared/constants/enums.js';
import { inquiryListQuerySchema, inquiryUpdateSchema, inquiryNoteSchema, inquiryRepliedSchema, mediaUploadQuerySchema, directUploadStartSchema, directUploadCompleteSchema } from '../../../shared/validation/admin.js';
import { z } from 'zod';
import { captionSchema, captionLang } from '../../../shared/validation/captions.js';
import { themeCss, THEME_INIT } from '../../../shared/validation/theme.js';
import { logoSvg } from '../../../shared/branding/logo.js';
import { staticHandler } from './staticFiles.js';
import { seoRoutes } from '../modules/seo/seo.routes.js';
import { getCookie } from 'hono/cookie';
import { createRestrictedService } from '../modules/restricted/restricted.service.js';
import { restrictedRoutes } from '../modules/restricted/restricted.routes.js';
import { GRANT_COOKIE, NO_STORE } from '../modules/restricted/grant.js';

const WEB_CLIENT_DIR = fileURLToPath(new URL('../../../apps/web/dist/client', import.meta.url));

const ADMIN_DIR = fileURLToPath(new URL('../../../apps/admin/public', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const eventSchema = z.object({
  type: z.enum(EVENT_TYPES), source: z.enum(TRAFFIC_SOURCES).optional(), projectId: z.string().uuid().nullable().optional(),
  visitId: z.string().min(8).max(64),
  metric: z.enum(VITAL_METRICS).optional(), value: z.number().finite().optional(), path: z.string().max(200).optional(),
}).strict().refine((e) => e.type !== 'WEB_VITAL' || (e.metric && e.value !== undefined && e.path), { message: 'WEB_VITAL needs metric, value and path' });

const MULTIPART = /^multipart\/form-data/i;
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const VIEWER_DIR = fileURLToPath(new URL('../../static/viewer/', import.meta.url));

export function createApp({ config: baseConfig, db, pool, cache, storage, web = null, logger = console, integrations = /** @type {any} */ ({}) }) {
  const config = { ...baseConfig, storageOrigin: storage.origin ?? null };
  const alerts = createAlerts({ url: config.SECURITY_ALERT_WEBHOOK });
  const audit = async (e) => { await db.insert(auditLogs).values({ ...e, metadata: e.metadata ?? {} }); alerts.onAudit(e.action); };
  const auth = createAuthService({ db, config });
  const hooks = {};
  const content = createContentService({ db, cache, audit, secret: config.SERVER_SECRET });
  const projects = createProjectsService({ db, cache, audit, config, hooks, content });
  const jobs = createJobsService({ db, logger, ...(integrations.jobs ?? {}) });
  const video = integrations.video ?? createVideoTools({ ffmpegPath: config.FFMPEG_PATH, ffprobePath: config.FFPROBE_PATH, maxSeconds: config.MAX_VIDEO_SECONDS, maxAudioSeconds: config.MAX_AUDIO_SECONDS });
  const media = createMediaService({ db, storage, audit, jobs, video, maxVideoBytes: config.MAX_VIDEO_BYTES, presignSeconds: config.MEDIA_PRESIGN_SECONDS, limits: { audioBytes: config.MAX_AUDIO_BYTES, documentBytes: config.MAX_DOCUMENT_BYTES, modelBytes: config.MAX_MODEL_BYTES } });
  jobs.register('media.video', async ({ mediaId }, job) => { await media.processVideo(mediaId, job); });
  jobs.register('media.variants', async ({ mediaId }) => { await media.generateVariants(mediaId); });
  jobs.register('media.audio', async ({ mediaId }, job) => { await media.processAudio(mediaId, job); });
  jobs.register('media.sweep', async () => { await media.expireUploads(); return media.sweepOrphans(); });
  jobs.register('analytics.rollup', async () => { await rollupDays(db); });
  jobs.register('analytics.reactions.reconcile', async () => reconcileReactionCounters(db));
  jobs.register('retention.purge', async () => { await purgeExpired(db, new Date(), { storage }); });
  const cms = createCmsService({ db, cache, audit, config });
  const email = createEmailService({ db, cms, audit, ...(integrations.email ?? {}) });
  const inbound = createInboundService({ pool, audit, email, getConfig: () => cms.secretGet('integration.inbound_email'), ...(integrations.inbound ?? {}) });
  jobs.register(FOLLOW_UP_JOB, async ({ followUpId }) => { await inbound.deliver(followUpId); });
  const passwordReset = createPasswordResetService({ db, config, auth, email, audit });
  const redirects = createRedirectsService({ db, cache, audit });
  const taxonomy = createTaxonomyService({ db, cache, audit });
  const imports = createImportsService({ db, projects, audit, githubToken: async () => (await cms.secretGet('integration.github'))?.secret.token ?? null, ...(integrations.imports ?? {}) });
  jobs.register('imports.resync', async () => imports.resyncDue());
  const ai = createAiService({ db, projects, content, cms, audit, media, ...(integrations.ai ?? {}) });
  const scanner = integrations.scanner ?? createScanner({ clamav: config.CLAMAV_HOST ? createClamAv({ host: config.CLAMAV_HOST, port: config.CLAMAV_PORT }) : null });
  const inquiries = createInquiriesService({ db, projects, audit, storage: config.INQUIRY_ATTACHMENTS === 'true' ? storage : null, scanner, limits: { maxFiles: config.INQUIRY_ATTACHMENT_MAX_FILES, maxBytes: config.INQUIRY_ATTACHMENT_MAX_BYTES } });
  const analytics = createAnalyticsService({ db, config, projects });
  const engagement = createEngagementService({ db, cache, audit, analytics });
  const vault = createVaultService({ db, config, auth, scanner: config.CLAMAV_HOST ? scanner : null, storage, requireScanner: config.isProd });
  jobs.register('vault.attachments.migrate', async () => vault.migrateLegacyAttachments(100));
  registerVaultReminderJobs({ jobs, vault, email, config });
  const restricted = createRestrictedService({ db, config, analytics });
  hooks.restrictionChanged = () => restricted.revokeAll();
  const hasGrant = async (c) => (await restricted.check(getCookie(c, GRANT_COOKIE))).granted;

  // Draft access needs BOTH a live owner session and a preview signature issued to that session.
  const ownerSession = async (c) => { const a = await auth.authenticate(getCookie(c, SESSION_COOKIE)); return a && a.user.role === 'OWNER' ? a.session : null; };
  const PREVIEW_PREFIX = 'hx_preview_';
  async function previewMedia(c, id) {
    const previews = Object.entries(getCookie(c)).filter(([name]) => name.startsWith(PREVIEW_PREFIX));
    if (!previews.length) return null;
    const session = await ownerSession(c);
    if (!session) return null;
    for (const [name, value] of previews) {
      const projectId = name.slice(PREVIEW_PREFIX.length); const [exp, sig] = String(value).split('.');
      if (!/^[0-9a-f-]{36}$/.test(projectId) || !projects.previewValid(projectId, exp, sig, session.id)) continue;
      try { return await media.metaPreview(id, projectId); } catch (e) { if (!(e instanceof AppError) || e.status !== 404) throw e; }
    }
    return null;
  }
  async function previewSiteMedia(c, id) {
    const value = getCookie(c, 'hx_site_preview');
    if (!value) return null;
    const session = await ownerSession(c);
    if (!session || !cms.sitePreviewMediaValid(value, session.id, id)) return null;
    try { return await media.metaSitePreview(id); } catch (e) { if (!(e instanceof AppError) || e.status !== 404) throw e; return null; }
  }
  // Public first, then restricted access, then session-bound previews. Preview cookies never grant general media access.
  async function resolveMedia(c, id) {
    try { return { meta: await media.metaPublic(id), scope: 'public' }; } catch (e) {
      if (!(e instanceof AppError) || e.status !== 404) throw e;
      if (await hasGrant(c)) {
        try { return { meta: await media.metaRestricted(id), scope: 'restricted' }; } catch (e2) { if (!(e2 instanceof AppError) || e2.status !== 404) throw e2; }
      }
      const meta = await previewMedia(c, id) ?? await previewSiteMedia(c, id);
      if (!meta) throw e;
      return { meta, scope: 'preview' };
    }
  }
  /** Set short-lived, session-bound media cookies only for IDs referenced by a valid preview. */
  const previewCookie = async (c) => {
    if (c.req.path === '/' && c.req.query('preview')) {
      const session = await ownerSession(c);
      if (!session) return null;
      const site = cms.sitePreviewMediaCookie(c.req.query('preview'), session.id);
      if (!site) return null;
      return `hx_site_preview=${site.value}; Path=/media; HttpOnly; SameSite=Strict; Max-Age=${Math.max(1, Math.ceil((Number(new Date(site.expiresAt)) - Date.now()) / 1000))}${config.isProd ? '; Secure' : ''}`;
    }
    const id = /^\/preview\/([0-9a-f-]{36})$/.exec(c.req.path)?.[1]; const exp = c.req.query('exp'); const sig = c.req.query('sig');
    const session = id ? await ownerSession(c) : null;
    if (!session || !projects.previewValid(id, exp, sig, session.id)) return null;
    return `${PREVIEW_PREFIX}${id}=${exp}.${sig}; Path=/media; HttpOnly; SameSite=Strict; Max-Age=${Math.ceil((Number(exp) - Date.now()) / 1000)}${config.isProd ? '; Secure' : ''}`;
  };

  const app = router();
  // Registered first so it runs last: only the admin workspace may ask for the microphone (Vault recording).
  const adminMic = async (c, next) => { await next(); c.res.headers.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()'); };
  app.use('/backdoor', adminMic); app.use('/backdoor/*', adminMic);
  app.use('*', securityHeaders(config));
  app.use('*', clientIp(config));
  app.use('/api/admin/auth/*', async (c, next) => { await next(); if (c.req.method === 'POST' && [401, 429].includes(c.res.status)) alerts.send(c.res.status === 429 ? 'auth.rate_limited' : 'auth.rejected'); });
  app.onError(errorHandler(logger));
  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } }, 404));

  const v1 = router();
  v1.get('/health', async (c) => {
    let dbOk = false; try { await pool.query('select 1'); dbOk = true; } catch { }
    const body = { status: dbOk && cache.listening ? 'ok' : 'degraded', checks: { postgres: dbOk, cacheInvalidationListener: cache.listening } };
    return c.json(body, dbOk ? 200 : 503);
  });
  v1.route('/', publicProjectRoutes({ projects, ownerSession, hasGrant }));
  v1.route('/', publicContentRoutes({ content }));
  v1.route('/', publicTaxonomyRoutes({ taxonomy }));
  app.route('/', seoRoutes({ projects, config, cms }));
  app.route('/', feedRoutes({ cms, content, config }));
  const attachmentBudget = config.INQUIRY_ATTACHMENT_MAX_FILES * config.INQUIRY_ATTACHMENT_MAX_BYTES + 64 * 1024;
  const tooLarge = (c) => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Body too large', details: [] } }, 413);
  // JSON stays tiny; only a multipart request (a form with attachments) gets the larger budget.
  const inquiryBodyLimit = async (c, next) => {
    const multipart = MULTIPART.test(c.req.header('content-type') ?? '');
    if (multipart && config.INQUIRY_ATTACHMENTS !== 'true') return c.json({ error: { code: 'ATTACHMENTS_DISABLED', message: 'Attachments are not available', details: [] } }, 415);
    return bodyLimit({ maxSize: multipart ? attachmentBudget : 32 * 1024, onError: tooLarge })(c, next);
  };
  async function readInquiry(c) {
    if (!MULTIPART.test(c.req.header('content-type') ?? '')) return { raw: await readJson(c), files: [] };
    let form;
    try { form = await c.req.parseBody({ all: true }); } catch { throw new AppError(400, 'BAD_REQUEST', 'Malformed form data'); }
    const one = (v) => { const x = Array.isArray(v) ? v[v.length - 1] : v; return typeof x === 'string' ? x : undefined; };
    const many = (v) => [v ?? []].flat().filter((x) => typeof x === 'string' && x);
    const uploads = [form.attachments ?? []].flat().filter((f) => typeof f !== 'string' && (f.size > 0 || f.name));
    if (uploads.length > config.INQUIRY_ATTACHMENT_MAX_FILES) throw new AppError(422, 'VALIDATION_FAILED', `At most ${config.INQUIRY_ATTACHMENT_MAX_FILES} attachments`, [{ path: 'attachments', message: `at most ${config.INQUIRY_ATTACHMENT_MAX_FILES} files` }]);
    const raw = { name: one(form.name) ?? '', email: one(form.email) ?? '', message: one(form.message) ?? '', requirements: one(form.requirements) ?? '', projectId: one(form.projectId) || null, starredProjectIds: many(form.starredProjectIds), website: one(form.website) };
    for (const k of ['source', 'turnstileToken']) { const v = one(form[k]); if (v) raw[k] = v; }
    const files = [];
    for (const f of uploads) files.push({ name: f.name || 'attachment', bytes: Buffer.from(await f.arrayBuffer()) });
    return { raw, files };
  }
  v1.post('/inquiries', inquiryBodyLimit, rateLimit({ name: 'inquiry', limit: 5, windowMs: 10 * 60_000 }), async (c) => {
    const { raw, files } = await readInquiry(c);
    const input = parse(inquirySchema, raw);
    if (turnstileEnabled(config) && !input.website) {
      const v = await verifyTurnstile({ secret: config.TURNSTILE_SECRET_KEY, token: input.turnstileToken, ip: /** @type {any} */ (c).get('clientIp'), fetchImpl: integrations.turnstileFetch ?? fetch });
      if (!v.ok && v.reason === 'unavailable') return c.json({ error: { code: 'VERIFICATION_UNAVAILABLE', message: 'Spam check is unavailable. Please try again shortly.', details: [] } }, 503);
      if (!v.ok) return c.json({ error: { code: 'VALIDATION_FAILED', message: 'Verification failed', details: [{ path: 'turnstileToken', message: 'Please complete the verification and try again' }] } }, 422);
    }
    const { turnstileToken: _token, ...clean } = input;
    const r = await inquiries.submit(clean, { includeRestricted: await hasGrant(c), files });
    return c.json({ data: { accepted: r.accepted } }, 202);
  });
  v1.post('/events', bodyLimit({ maxSize: 2048 }), rateLimit({ name: 'events', limit: config.PAGE_RATE_LIMIT * 2, windowMs: 60_000 }), async (c) => {
    const e = parse(eventSchema, await readJson(c));
    const userAgent = c.req.header('user-agent') ?? '';
    const country = c.req.header(config.COUNTRY_HEADER);
    if (e.type === 'WEB_VITAL') await analytics.recordVital({ metric: e.metric, value: e.value, path: e.path, visitId: e.visitId, userAgent, country });
    else if (e.type.startsWith('GATE_')) await analytics.recordGate({ type: e.type, visitId: e.visitId, userAgent });
    else await analytics.record({ ...e, projectId: e.projectId ?? null, userAgent, country, includeRestricted: await hasGrant(c) });
    return c.body(null, 204);
  });
  v1.get('/status', async (c) => {
    c.header('Cache-Control', 'no-store');
    try { await pool.query('select 1'); return c.json({ data: { status: 'operational', maintenance: !!(await cms.maintenance()).enabled } }); }
    catch { return c.json({ data: { status: 'degraded', maintenance: false } }, 503); }
  });
  v1.route('/', publicCmsRoutes({ cms, ownerSession }));
  v1.route('/', publicEngagementRoutes({ engagement, hasGrant }));
  v1.route('/restricted', restrictedRoutes({ restricted, projects, config, journal: cms }));
  v1.route('/', inboundWebhookRoutes({ inbound }));
  app.route('/api/v1', v1);

  const admin = router();
  admin.route('/auth', authRoutes({ auth, config, audit, passwordReset }));
  const guarded = router();
  guarded.use('*', requireAdmin({ auth, config }));
  // Not every admin write invalidates its own tags, so any successful one flushes the caches on all instances.
  guarded.use('*', async (c, next) => {
    await next();
    if (!['GET', 'HEAD'].includes(c.req.method) && c.res.status < 400) await cache.invalidate(['*']);
  });
  guarded.route('/', adminProjectRoutes({ projects }));
  guarded.route('/', adminContentRoutes({ content }));
  guarded.route('/', importRoutes({ imports }));
  guarded.route('/', aiRoutes({ ai }));
  guarded.route('/', redirectRoutes({ redirects }));
  guarded.route('/', taxonomyRoutes({ taxonomy }));
  guarded.route('/', adminEngagementRoutes({ engagement }));
  guarded.route('/', adminCmsRoutes({ cms, email }));
  guarded.route('/', draftRoutes({ db }));
  guarded.route('/', adminInboundRoutes({ inbound, cms }));
  guarded.route('/vault', vaultRoutes({ vault, audit, journal: cms }));
  guarded.get('/health', async (c) => {
    const started = Date.now(); let database = { ok: false, latencyMs: null, migrations: null };
    try { const r = await pool.query('select count(*)::int n from drizzle.__drizzle_migrations'); database = { ok: true, latencyMs: Date.now() - started, migrations: r.rows[0].n }; } catch { }
    let store = { ok: false };
    try { const probe = Buffer.from(String(Date.now())); await storage.put('health/probe', probe); store = { ok: Buffer.compare(await storage.get('health/probe'), probe) === 0 }; } catch { }
    let worker;
    try { worker = await jobs.heartbeat(); } catch { worker = { running: true, healthy: false }; }
    const ok = database.ok && store.ok && cache.listening && worker.healthy;
    return c.json({ data: { status: ok ? 'ok' : 'degraded', database, storage: store, cacheInvalidationListener: cache.listening, worker, uptimeSeconds: Math.round(process.uptime()), node: process.version } }, ok ? 200 : 503);
  });
  guarded.get('/analytics/report', async (c) => { const q = parse(reportQuerySchema, c.req.query()); return c.json({ data: await analytics.report({ ...q, compare: q.compare === 'true' }) }); });
  guarded.get('/dashboard', async (c) => c.json({ data: { ...(await analytics.dashboard()), vault: { expiringWithin30Days: (await vault.expiring(30)).length }, followUpsDue: await inquiries.dueFollowUps() } }));
  const layoutSchema = z.object({ order: z.array(z.string().regex(/^[a-z]{1,30}$/)).max(30) }).strict();
  guarded.get('/dashboard/layout', async (c) => { const [u] = await db.select({ layout: users.dashboardLayout }).from(users).where(eq(users.id, c.get('auth').user.id)); return c.json({ data: u?.layout ?? null }); });
  guarded.put('/dashboard/layout', async (c) => { const layout = parse(layoutSchema, await readJson(c)); await db.update(users).set({ dashboardLayout: layout }).where(eq(users.id, c.get('auth').user.id)); return c.json({ data: layout }); });
  guarded.get('/inquiries', async (c) => c.json({ data: await inquiries.list(parse(inquiryListQuerySchema, c.req.query())) }));
  guarded.get('/inquiries/:id', async (c) => c.json({ data: await inquiries.get(uuidParam(c)) }));
  guarded.patch('/inquiries/:id', async (c) => c.json({ data: await inquiries.update(uuidParam(c), parse(inquiryUpdateSchema, await readJson(c)), c.get('auth').user.id) }));
  guarded.post('/inquiries/:id/notes', async (c) => c.json({ data: await inquiries.addNote(uuidParam(c), parse(inquiryNoteSchema, await readJson(c)).body, c.get('auth').user.id) }, 201));
  guarded.post('/inquiries/:id/replied', async (c) => c.json({ data: await inquiries.markReplied(uuidParam(c), parse(inquiryRepliedSchema, await c.req.json().catch(() => ({}))).channel, c.get('auth').user.id) }));
  guarded.get('/inquiries/:id/attachments/:attId', async (c) => {
    const { meta, bytes } = await inquiries.attachment(uuidParam(c), uuidParam(c, 'attId'), c.get('auth').user.id);
    return new Response(bytes, { headers: { 'Content-Type': meta.kind === 'TEXT' ? 'text/plain; charset=utf-8' : meta.mimeType, 'Content-Disposition': attachmentDisposition(meta.originalName), 'Content-Security-Policy': "sandbox; default-src 'none'", 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  });
  guarded.post('/inquiries/:id/convert', async (c) => c.json({ data: await inquiries.convertToProject(uuidParam(c), c.get('auth').user.id) }, 201));
  guarded.post('/media', bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => c.json({ error: { code: 'FILE_TOO_LARGE', message: 'Upload too large', details: [] } }, 413) }), async (c) => {
    const buf = Buffer.from(await c.req.arrayBuffer());
    return c.json({ data: await media.upload(buf, { altText: parse(mediaUploadQuerySchema, c.req.query()).alt }, c.get('auth').user.id) }, 201);
  });
  guarded.post('/media/video', bodyLimit({ maxSize: config.MAX_VIDEO_BYTES, onError: (c) => c.json({ error: { code: 'FILE_TOO_LARGE', message: 'Upload too large', details: [] } }, 413) }), async (c) => {
    const buf = Buffer.from(await c.req.arrayBuffer());
    return c.json({ data: await media.uploadVideo(buf, { altText: parse(mediaUploadQuerySchema, c.req.query()).alt }, c.get('auth').user.id) }, 202);
  });
  const sizeLimit = (max) => bodyLimit({ maxSize: max, onError: (c) => c.json({ error: { code: 'FILE_TOO_LARGE', message: 'Upload too large', details: [] } }, 413) });
  const rawUpload = async (c) => { const q = parse(mediaUploadQuerySchema, c.req.query()); return [Buffer.from(await c.req.arrayBuffer()), { altText: q.alt, name: q.name }, c.get('auth').user.id]; };
  guarded.post('/media/audio', sizeLimit(config.MAX_AUDIO_BYTES), async (c) => c.json({ data: await media.uploadAudio(...(await rawUpload(c))) }, 202));
  guarded.post('/media/document', sizeLimit(config.MAX_DOCUMENT_BYTES), async (c) => c.json({ data: await media.uploadDocument(...(await rawUpload(c))) }, 201));
  guarded.post('/media/model', sizeLimit(config.MAX_MODEL_BYTES), async (c) => c.json({ data: await media.uploadModel(...(await rawUpload(c))) }, 201));
  guarded.post('/media/uploads', async (c) => { const b = parse(directUploadStartSchema, await readJson(c)); return c.json({ data: await media.startDirectUpload({ kind: b.kind, filename: b.filename, size: b.size, altText: b.alt, partSizeBytes: config.S3_MULTIPART_PART_MB * 1024 * 1024 }, c.get('auth').user.id) }, 201); });
  guarded.post('/media/uploads/:id/complete', async (c) => { const b = parse(directUploadCompleteSchema, await readJson(c)); const m = await media.completeDirectUpload(uuidParam(c), b.parts, c.get('auth').user.id); return c.json({ data: m }, m.processingStatus === 'PROCESSING' ? 202 : 201); });
  guarded.delete('/media/uploads/:id', async (c) => c.json({ data: await media.abortDirectUpload(uuidParam(c), c.get('auth').user.id) }));
  guarded.get('/media', async (c) => c.json({ data: await media.list() }));
  guarded.post('/media/sweep', async (c) => c.json({ data: await media.sweepOrphans() }));
  guarded.get('/media/unreferenced', async (c) => c.json({ data: { ids: await media.unreferenced() } }));
  guarded.get('/media/:id/variants', async (c) => c.json({ data: await media.variantsOf(uuidParam(c)) }));
  guarded.get('/jobs', async (c) => c.json({ data: { counts: await jobs.counts(), items: await jobs.list(c.req.query('status') || undefined) } }));
  guarded.post('/jobs/:id/retry', async (c) => c.json({ data: await jobs.retryDead(uuidParam(c)) }));
  guarded.get('/media/:id/raw', async (c) => { const { meta, bytes } = await media.getAdmin(uuidParam(c)); return new Response(bytes, { headers: { 'Content-Type': meta.mimeType, 'Cache-Control': 'private, no-store', ...(meta.kind === 'DOCUMENT' ? { 'Content-Disposition': attachmentDisposition(meta.originalName ?? 'document.pdf'), 'Content-Security-Policy': "sandbox; default-src 'none'" } : {}) } }); });
  // A short-lived link straight to object storage (S3 driver), or the authenticated raw route on local disk.
  guarded.get('/media/:id/url', async (c) => {
    const id = uuidParam(c); const m = (await media.getAdmin(id)).meta;
    const url = media.presignedUrl(m, { filename: m.originalName ?? undefined });
    return c.json({ data: url ? { url, expiresInSeconds: config.MEDIA_PRESIGN_SECONDS, direct: true } : { url: `/api/admin/media/${id}/raw`, expiresInSeconds: null, direct: false } });
  });
  guarded.get('/media/:id/captions', async (c) => c.json({ data: trackList((await media.getAdmin(uuidParam(c))).meta) }));
  guarded.put('/media/:id/captions', bodyLimit({ maxSize: 512 * 1024 }), async (c) => { await media.setCaption(uuidParam(c), parse(captionSchema, await readJson(c)), c.get('auth').user.id); return c.body(null, 204); });
  guarded.delete('/media/:id/captions/:lang', async (c) => { await media.removeCaption(uuidParam(c), parse(captionLang, c.req.param('lang')), c.get('auth').user.id); return c.body(null, 204); });
  guarded.get('/media/:id', async (c) => c.json({ data: await media.status(uuidParam(c)) }));
  admin.route('/', guarded);
  app.route('/api/admin', admin);

  // Static viewer assets. The 3D viewer page is framed with `sandbox allow-scripts` (an opaque origin), so these are
  // fetched cross-origin and need CORS; they are public, identical for everyone, and carry no secrets.
  const viewerAsset = (file, type) => async () => new Response(await fs.readFile(path.join(VIEWER_DIR, file)), { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } });
  app.get('/media-viewer/model-viewer.js', viewerAsset('model-viewer.js', 'text/javascript; charset=utf-8'));
  app.get('/media-viewer/viewer.css', viewerAsset('viewer.css', 'text/css; charset=utf-8'));
  // Only public models get a viewer: a sandboxed frame has no cookies, so it could never present a restricted-gate grant.
  app.get('/media/:id/viewer', async (c) => {
    const meta = await media.metaPublic(uuidParam(c));
    if (meta.kind !== 'MODEL') throw new AppError(404, 'NOT_FOUND', 'Not found');
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3D model</title><link rel="stylesheet" href="/media-viewer/viewer.css"><script src="/media-viewer/model-viewer.js"></script></head><body><model-viewer src="/media/${meta.id}" alt="${escapeHtml(meta.altText || '3D model')}" camera-controls touch-action="pan-y" auto-rotate shadow-intensity="0.6" interaction-prompt="none"></model-viewer></body></html>`;
    return new Response(html, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'X-Robots-Tag': 'noindex',
      // `sandbox` without allow-same-origin: no cookies, no storage, no access to the embedding page.
      'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:; worker-src blob:; frame-ancestors 'self'",
      'X-Frame-Options': 'SAMEORIGIN',
    } });
  });

  // Caption tracks follow exactly the same visibility rules as the video they belong to.
  const PREVIEW_CACHE = 'private, no-store';
  const captionSource = async (c) => {
    const { meta, scope } = await resolveMedia(c, uuidParam(c));
    if (scope === 'preview') c.header('X-Robots-Tag', 'noindex, nofollow');
    return { meta, cacheControl: scope === 'public' ? 'public, max-age=60' : scope === 'preview' ? PREVIEW_CACHE : NO_STORE };
  };
  const trackList = (meta) => meta.captions.map(({ lang, label }) => ({ lang, label }));
  app.get('/media/:id/captions', async (c) => {
    const { meta, cacheControl } = await captionSource(c);
    c.header('Cache-Control', cacheControl);
    return c.json({ data: trackList(meta) });
  });
  app.get('/media/:id/captions/:lang', async (c) => {
    const { meta, cacheControl } = await captionSource(c);
    const track = meta.captions.find((t) => t.lang === c.req.param('lang'));
    if (!track) throw new AppError(404, 'NOT_FOUND', 'Not found');
    return c.body(track.vtt, 200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': cacheControl });
  });

  app.get('/media/:id', async (c) => {
    const id = uuidParam(c);
    const width = Number(c.req.query('w')) || 0; const acceptAvif = /image\/avif/.test(c.req.header('accept') ?? '');
    const format = c.req.query('f') === 'jpeg' ? 'jpeg' : null;
    const { meta, scope } = await resolveMedia(c, id);
    const restrictedScope = scope === 'restricted';
    // Restricted files can be handed to the browser as a 5-minute storage link once the gate grant is verified.
    if (restrictedScope && config.MEDIA_PRESIGN_REDIRECT === 'true') {
      const url = media.presignedUrl(meta, { filename: meta.kind === 'DOCUMENT' ? (meta.originalName ?? 'document.pdf') : undefined });
      if (url) return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': NO_STORE, 'X-Robots-Tag': 'noindex, nofollow' } });
    }
    const variant = await media.variantFor(meta, { width, acceptAvif, format });
    const bytes = variant?.bytes ?? (await media.readOriginal(meta));
    const type = variant?.mimeType ?? meta.mimeType;
    const ranged = meta.kind === 'VIDEO' || meta.kind === 'AUDIO';
    const range = ranged ? c.req.header('range') : undefined;
    const send = (headers) => (ranged ? byteResponse(bytes, range, headers) : new Response(bytes, { headers }));
    const extra = meta.kind === 'DOCUMENT' ? { 'Content-Disposition': attachmentDisposition(meta.originalName ?? 'document.pdf'), 'Content-Security-Policy': "sandbox; default-src 'none'" }
      : meta.kind === 'MODEL' && !restrictedScope ? { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } : {};
    if (restrictedScope) return send({ 'Content-Type': type, 'Cache-Control': NO_STORE, 'X-Robots-Tag': 'noindex, nofollow', Vary: 'Accept', ...extra });
    if (scope === 'preview') return send({ 'Content-Type': type, 'Cache-Control': PREVIEW_CACHE, 'X-Robots-Tag': 'noindex, nofollow', Vary: 'Accept, Cookie', ...extra });
    const etag = `"${meta.sha256}${variant ? `-${width}${variant.format}` : ''}"`;
    if (!range && c.req.header('if-none-match') === etag) return c.body(null, 304, { ETag: etag, Vary: 'Accept', ...extra });
    return send({ 'Content-Type': type, 'Cache-Control': 'public, max-age=60', ETag: etag, Vary: 'Accept', ...extra });
  });

  // Approved tokens only; the stored setting chooses which mode is the default. Unlayered, so it overrides the defaults in @layer tokens.
  app.get('/favicon.svg', (c) => c.body(logoSvg(), 200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' }));
  // Runs before first paint so a saved light/dark choice never flashes. A file, because the CSP forbids inline script.
  app.get('/theme-init.js', (c) => c.body(THEME_INIT, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }));
  app.get('/theme.css', async (c) => {
    const token = c.req.query('preview');
    if (token) {
      const session = await ownerSession(c);
      if (!session) throw new AppError(404, 'NOT_FOUND', 'Not found');
      const settings = await cms.sitePreview(token, session.id);
      return c.body(themeCss(settings.theme), 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    }
    return c.body(themeCss((await cms.publicSite()).theme), 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate' });
  });

  app.get('/_astro/*', staticHandler(WEB_CLIENT_DIR));
  app.get('/identity', (c) => c.redirect('/identity/'));
  app.get('/identity/*', staticHandler(WEB_CLIENT_DIR, { prefix: '/identity/', immutable: false }));
  app.get('/placeholders/*', staticHandler(WEB_CLIENT_DIR, { prefix: '/placeholders/', immutable: false }));
  app.get('/images/*', staticHandler(WEB_CLIENT_DIR, { prefix: '/images/', immutable: false }));

  app.get('/backdoor/*', serveAdmin); app.get('/backdoor', serveAdmin);
  async function serveAdmin(c) {
    const rel = c.req.path.replace(/^\/backdoor\/?/, '') || 'index.html';
    if (rel === 'theme-rules.js') return new Response(await fs.readFile(new URL('../../../shared/validation/theme.js', import.meta.url)), { headers: { 'Content-Type': MIME['.js'] } });
    const file = path.resolve(ADMIN_DIR, rel);
    if (!file.startsWith(ADMIN_DIR + path.sep)) throw new AppError(404, 'NOT_FOUND', 'Not found');
    try { return new Response(await fs.readFile(file), { headers: { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' } }); }
    catch { return new Response(await fs.readFile(path.join(ADMIN_DIR, 'index.html')), { headers: { 'Content-Type': MIME['.html'] } }); }
  }

  app.all('*', rateLimit({ name: 'page', limit: config.PAGE_RATE_LIMIT, windowMs: 60_000 }), (c, next) => (isApiPath(c.req.path) ? next() : redirectHandler({ redirects })(c, next)), webGateway({ web, cache, config, maintenance: () => cms.maintenance(), theme: async () => (await cms.publicSite()).theme, previewCookie }));

  return { app, services: { passwordReset, redirects, cms, email, jobs, auth, projects, content, imports, engagement, media, inquiries, analytics, vault, restricted, audit } };
}
