import { and, eq, desc, isNull, isNotNull, inArray, lt, or, asc } from 'drizzle-orm';
import { projects, projectSources, projectSyncJobs } from '../../database/schema.js';
import { AppError, conflict, notFound, parse } from '../../core/errors.js';
import { safeFetch, SsrfError } from '../../core/ssrf.js';
import { inspectArchive, extractEntry, ArchiveError } from '../../core/archive.js';
import { projectCreateSchema } from '../../../../shared/validation/project.js';
import { normalizeUrl, parseGithubUrl, extractFromHtml, extractFromFiles, buildDiff, slugify, ImportInputError, IMPORTABLE_FIELDS } from './import-core.js';

const MAX_FILE = 1024 * 1024; const MAX_TOTAL = 10 * 1024 * 1024;
const GIT_FILES = ['README.md', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'tsconfig.json'];

const jobView = (j) => ({
  id: j.id, kind: j.kind, status: j.status, sourceKey: j.sourceKey, sourceUrl: j.sourceUrl, projectId: j.projectId, baseVersion: j.baseVersion,
  isNew: !j.projectId, proposed: j.proposed, diff: j.diff, evidence: j.evidence, createdAt: j.createdAt.toISOString(), resolvedAt: j.resolvedAt?.toISOString() ?? null,
});

export function createImportsService({ db, projects: projectsSvc, audit, fetcher = safeFetch, githubFetch = fetch, githubToken = async () => null }) {
  const wrap = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e instanceof SsrfError) throw new AppError(422, 'IMPORT_BLOCKED', e.message, [{ path: 'url', message: e.code }]);
      if (e instanceof ArchiveError) throw new AppError(422, 'ARCHIVE_REJECTED', e.message, (e.details ?? []).slice(0, 20).map((d) => ({ path: d.entry ?? 'archive', message: `${d.code}: ${d.message}` })));
      if (e instanceof ImportInputError) throw new AppError(422, 'IMPORT_INVALID', e.message, [{ path: 'source', message: e.code }]);
      throw e;
    }
  };

  async function createJob({ kind, sourceKey, sourceUrl, extraction }, actor) {
    const [source] = await db.select().from(projectSources).where(and(eq(projectSources.kind, kind), eq(projectSources.sourceKey, sourceKey)));
    let project = null;
    if (source) {
      [project] = await db.select().from(projects).where(eq(projects.id, source.projectId));
      if (!project || project.deletedAt) throw conflict('SOURCE_PROJECT_DELETED', 'This source belongs to a deleted project. Restore that project to synchronise it.', { projectId: source.projectId });
    }
    const proposed = Object.fromEntries(IMPORTABLE_FIELDS.filter((f) => f in extraction.fields).map((f) => [f, extraction.fields[f]]));
    if (!Object.keys(proposed).length) throw new AppError(422, 'IMPORT_EMPTY', 'Nothing usable could be extracted from this source');
    const diff = buildDiff({ current: project, lastSnapshot: source?.lastSnapshot ?? {}, proposed });
    const [job] = await db.insert(projectSyncJobs).values({
      projectId: project?.id ?? null, sourceId: source?.id ?? null, kind, sourceKey, sourceUrl, baseVersion: project?.version ?? null,
      proposed, diff: project ? diff : diff.map((d) => ({ ...d, oldValue: null })), evidence: extraction.evidence ?? {},
    }).returning();
    await audit({ actorUserId: actor, action: 'import.inspect', entityType: 'project_sync_job', entityId: job.id, metadata: { kind, matched: !!project } });
    return { ...jobView(job), matchedProject: project ? { id: project.id, name: project.name, slug: project.slug } : null, noChanges: !!project && diff.length === 0 };
  }

  async function githubJson(path, token) {
    const headers = { accept: 'application/vnd.github+json', 'user-agent': 'HAMXELL-Importer/1', 'x-github-api-version': '2022-11-28' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await githubFetch(`https://api.github.com${path}`, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429) throw new AppError(429, 'IMPORT_RATE_LIMITED', 'GitHub refused the request (rate limit or permissions)');
    if (!res.ok) throw new AppError(502, 'IMPORT_PROVIDER_ERROR', `GitHub responded with ${res.status}`);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_FILE * 2) throw new AppError(422, 'IMPORT_TOO_LARGE', 'GitHub response is too large');
    return res.json();
  }

  const svc = {
    startUrl: (rawUrl, actor) => wrap(async () => {
      const { key } = normalizeUrl(rawUrl);
      const res = await fetcher(rawUrl);
      if (res.status < 200 || res.status >= 300) throw new AppError(422, 'IMPORT_UNREACHABLE', `The site answered with HTTP ${res.status}`);
      const ct = String(res.headers['content-type'] ?? '');
      if (!/text\/html|application\/xhtml\+xml/i.test(ct)) throw new AppError(422, 'IMPORT_UNSUPPORTED', 'Only HTML pages can be imported from a URL');
      return createJob({ kind: 'URL', sourceKey: key, sourceUrl: res.finalUrl, extraction: extractFromHtml(res.body.toString('utf8'), res.finalUrl) }, actor);
    }),

    startGit: (rawUrl, actor) => wrap(async () => {
      const repo = parseGithubUrl(rawUrl); const token = await githubToken();
      const meta = await githubJson(`/repos/${repo.owner}/${repo.repo}`, token);
      if (!meta) throw new AppError(422, 'IMPORT_UNREACHABLE', 'Repository not found or not accessible with the configured token');
      const files = {}; let total = 0;
      for (const f of GIT_FILES) {
        const item = await githubJson(`/repos/${repo.owner}/${repo.repo}/contents/${f}`, token);
        if (!item || Array.isArray(item) || item.type !== 'file' || typeof item.content !== 'string') continue;
        if (item.size > MAX_FILE) continue;
        const text = Buffer.from(item.content, 'base64').toString('utf8');
        total += Buffer.byteLength(text); if (total > MAX_TOTAL) throw new AppError(422, 'IMPORT_TOO_LARGE', 'Repository files exceed the import limit');
        files[f] = text;
      }
      const extraction = extractFromFiles(files);
      if (typeof meta.description === 'string' && !extraction.fields.summary) extraction.fields.summary = meta.description.trim().slice(0, 400);
      if (typeof meta.homepage === 'string' && /^https:\/\//i.test(meta.homepage) && !extraction.fields.externalUrl) extraction.fields.externalUrl = meta.homepage.slice(0, 500);
      if (!extraction.fields.name) extraction.fields.name = String(meta.name ?? repo.repo).slice(0, 120);
      if (Array.isArray(meta.topics) && meta.topics.length) extraction.fields.tags = [...new Set([...(extraction.fields.tags ?? []), ...meta.topics.filter((t) => typeof t === 'string')])].slice(0, 20);
      if (typeof meta.language === 'string' && meta.language) {
        extraction.fields.technologies = [...new Set([...(extraction.fields.technologies ?? []), meta.language])];
        extraction.evidence.technologies[meta.language] = 'GitHub primary language';
      }
      return createJob({ kind: 'GIT', sourceKey: repo.key, sourceUrl: repo.url, extraction }, actor);
    }),

    startArchive: (buf, /** @type {{ filename?: string }} */ { filename } = {}, actor) => wrap(async () => {
      const entries = inspectArchive(buf);
      const roots = new Set(entries.filter((e) => !e.isDir).map((e) => e.name.split('/')[0]));
      const hasRoot = roots.size === 1 && entries.some((e) => e.name.includes('/'));
      const root = hasRoot ? [...roots][0] : null;
      const rel = (n) => (root ? n.slice(root.length + 1) : n);
      const wanted = (r) => /^readme(\.(md|markdown|txt))?$/i.test(r) || ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'tsconfig.json'].includes(r);
      const files = {}; let total = 0;
      for (const e of entries) {
        if (e.isDir) continue; const r = rel(e.name);
        if (!r || r.includes('/') || !wanted(r) || e.uncompressedSize > MAX_FILE) continue;
        const text = extractEntry(buf, e, { maxBytes: MAX_FILE }).toString('utf8');
        total += Buffer.byteLength(text); if (total > MAX_TOTAL) throw new AppError(422, 'IMPORT_TOO_LARGE', 'Archive files exceed the import limit');
        files[r] = text;
      }
      if (!Object.keys(files).length) throw new AppError(422, 'IMPORT_EMPTY', 'The archive has no README or manifest file at its top level');
      const extraction = extractFromFiles(files);
      const base = extraction.manifestName ?? root ?? String(filename ?? '').replace(/\.zip$/i, '');
      if (!base) throw new AppError(422, 'IMPORT_INVALID', 'Cannot identify this archive: no package name, root folder or file name');
      if (!extraction.fields.name) extraction.fields.name = base.slice(0, 120);
      return createJob({ kind: 'ARCHIVE', sourceKey: `archive:${base.toLowerCase().trim()}`, sourceUrl: null, extraction }, actor);
    }),

    async list() { return (await db.select().from(projectSyncJobs).orderBy(desc(projectSyncJobs.createdAt)).limit(50)).map(jobView); },
    async get(id) {
      const [j] = await db.select().from(projectSyncJobs).where(eq(projectSyncJobs.id, id)); if (!j) throw notFound('import');
      return jobView(j);
    },
    async reject(id, actor) {
      const rows = await db.update(projectSyncJobs).set({ status: 'REJECTED', resolvedAt: new Date() }).where(and(eq(projectSyncJobs.id, id), eq(projectSyncJobs.status, 'PENDING_REVIEW'))).returning();
      if (!rows.length) { await svc.get(id); throw conflict('NOT_PENDING', 'This import was already resolved'); }
      await audit({ actorUserId: actor, action: 'import.reject', entityType: 'project_sync_job', entityId: id });
      return jobView(rows[0]);
    },

    async apply(id, { fields, overrideManual = [], slug }, actor) {
      const [job] = await db.select().from(projectSyncJobs).where(eq(projectSyncJobs.id, id)); if (!job) throw notFound('import');
      if (job.status !== 'PENDING_REVIEW') throw conflict('NOT_PENDING', 'This import was already resolved');
      const diffByField = new Map(job.diff.map((d) => [d.field, d]));
      for (const f of fields) if (!diffByField.has(f)) throw new AppError(422, 'VALIDATION_FAILED', 'Field is not part of this import', [{ path: 'fields', message: `${f} has no proposed change` }]);
      const picked = Object.fromEntries(fields.map((f) => [f, diffByField.get(f).proposedValue]));
      let project; let created = false;

      if (!job.projectId) {
        if (!('name' in picked)) throw new AppError(422, 'VALIDATION_FAILED', 'A new project needs a name', [{ path: 'fields', message: 'include name' }]);
        const [taken] = await db.select({ id: projectSources.id }).from(projectSources).where(and(eq(projectSources.kind, job.kind), eq(projectSources.sourceKey, job.sourceKey)));
        if (taken) throw conflict('ALREADY_IMPORTED', 'A project was already created from this source. Run the import again to synchronise it.');
        const base = slug ?? slugify(picked.name);
        for (let n = 1; n <= 20 && !project; n++) {
          const candidate = n === 1 ? base : `${base.slice(0, 74)}-${n}`;
          try { project = await projectsSvc.create(parse(projectCreateSchema, { ...picked, slug: candidate }), actor); }
          catch (e) { if (e instanceof AppError && e.code === 'SLUG_TAKEN' && !slug) continue; throw e; }
        }
        if (!project) throw conflict('SLUG_TAKEN', 'Could not find a free slug');
        created = true;
        await db.insert(projectSources).values({ projectId: project.id, kind: job.kind, sourceKey: job.sourceKey, sourceUrl: job.sourceUrl, lastSnapshot: picked, lastSyncedAt: new Date() });
      } else {
        const [cur] = await db.select().from(projects).where(and(eq(projects.id, job.projectId), isNull(projects.deletedAt)));
        if (!cur) throw notFound('project');
        if (cur.version !== job.baseVersion) throw conflict('STALE_COMPARISON', 'The project changed after this comparison was made. Re-run the import to compare again.', { currentVersion: cur.version, comparedVersion: job.baseVersion });
        const blocked = fields.filter((f) => diffByField.get(f).manuallyEdited && !overrideManual.includes(f));
        if (blocked.length) throw conflict('MANUAL_EDIT_PROTECTED', 'These fields were edited by hand. Approve them explicitly to overwrite.', { fields: blocked });
        project = await projectsSvc.update(cur.id, { ...picked, expectedVersion: cur.version }, actor, `imported from ${job.kind.toLowerCase()} source`);
        const [src] = await db.select().from(projectSources).where(eq(projectSources.id, job.sourceId));
        if (src) await db.update(projectSources).set({ lastSnapshot: { ...src.lastSnapshot, ...picked }, lastSyncedAt: new Date(), sourceUrl: job.sourceUrl ?? src.sourceUrl }).where(eq(projectSources.id, src.id));
      }
      await db.update(projectSyncJobs).set({ status: 'APPLIED', resolvedAt: new Date(), projectId: project.id }).where(eq(projectSyncJobs.id, id));
      await audit({ actorUserId: actor, action: created ? 'import.create_project' : 'import.sync', entityType: 'project', entityId: project.id, metadata: { jobId: id, fields } });
      return { project, created, promptRelease: !created };
    },

    /**
     * @param {{ olderThanDays?: number, limit?: number, now?: number }} [opts]
     */
    async resyncDue({ olderThanDays = 7, limit = 10, now = Date.now() } = {}) {
      const cutoff = new Date(now - olderThanDays * 86400_000);
      const out = { checked: 0, queued: 0, unchanged: 0, skipped: 0, failed: 0, stoppedEarly: false };
      const sources = await db.select().from(projectSources)
        .where(and(inArray(projectSources.kind, ['URL', 'GIT']), isNotNull(projectSources.sourceUrl), or(isNull(projectSources.lastSyncedAt), lt(projectSources.lastSyncedAt, cutoff))))
        .orderBy(asc(projectSources.lastSyncedAt)).limit(limit * 3);
      for (const src of sources) {
        if (out.checked >= limit) break;
        const [pending] = await db.select({ id: projectSyncJobs.id }).from(projectSyncJobs).where(and(eq(projectSyncJobs.sourceId, src.id), eq(projectSyncJobs.status, 'PENDING_REVIEW'))).limit(1);
        const [proj] = await db.select({ deletedAt: projects.deletedAt }).from(projects).where(eq(projects.id, src.projectId));
        if (pending || !proj || proj.deletedAt) { out.skipped++; continue; }
        out.checked++;
        try {
          const job = src.kind === 'URL' ? await svc.startUrl(src.sourceUrl, null) : await svc.startGit(src.sourceUrl, null);
          if (job.matchedProject?.id !== src.projectId) {
            await db.delete(projectSyncJobs).where(eq(projectSyncJobs.id, job.id)); out.failed++; continue;
          }
          if (job.noChanges) {
            await db.delete(projectSyncJobs).where(eq(projectSyncJobs.id, job.id));
            await db.update(projectSources).set({ lastSyncedAt: new Date(now) }).where(eq(projectSources.id, src.id)); out.unchanged++;
          } else out.queued++;
        } catch (e) {
          out.failed++;
          if (e instanceof AppError && e.code === 'IMPORT_RATE_LIMITED') { out.stoppedEarly = true; break; }
        }
      }
      await audit({ actorUserId: null, action: 'import.resync', entityType: 'project_source', entityId: null, metadata: out });
      return out;
    },

    async sourcesFor(projectId) {
      return (await db.select().from(projectSources).where(eq(projectSources.projectId, projectId))).map((s) => ({ id: s.id, kind: s.kind, sourceKey: s.sourceKey, sourceUrl: s.sourceUrl, lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null }));
    },
  };
  return svc;
}
