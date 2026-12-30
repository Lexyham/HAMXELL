import { and, or, eq, isNull, asc, desc, sql, ilike, inArray } from 'drizzle-orm';
import { journalPosts, pages, capabilities, projects, vaultNotes, siteSettings, siteConfigSnapshots, revisions, media } from '../../database/schema.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { encrypt, decrypt, hmac, timingSafeEqualStr } from '../../core/crypto.js';
import { DEFAULT_THEME, normalizeTheme } from '../../../../shared/validation/theme.js';
import { SETTING_SCHEMAS, SETTING_KEYS } from '../../../../shared/validation/cms.js';

const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const dec = (s) => { try { return JSON.parse(Buffer.from(s, 'base64url').toString()); } catch { throw new AppError(400, 'BAD_CURSOR', 'Invalid cursor'); } };
const pgCode = (e) => e?.code ?? e?.cause?.code;
const readingMinutes = (text) => Math.max(1, Math.round(text.trim().split(/\s+/).filter(Boolean).length / 200));
const SNAPSHOT_KEEP = 10;
const ENV_LINE = /^\s*(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*\S+/;
const JOURNAL_IMAGE = /!\[([^\]\n]{0,300})\]\(\/media\/([0-9a-f-]{36})\)/gi;
const journalImageIds = (body = '') => [...String(body).replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '').matchAll(new RegExp(JOURNAL_IMAGE.source, 'gi'))].map((m) => m[2].toLowerCase());

// Vault rich text is stored as allow-listed HTML. Journal content remains Markdown-only,
// so convert the small editor HTML vocabulary before image scanning / promotion.
function richHtmlToMarkdown(source = '') {
  let s = String(source ?? '');
  if (!/<\/?(?:p|div|h[1-6]|ul|ol|li|strong|b|em|i|u|s|del|blockquote|pre|code|a|br|hr|table|tr|td|th)\b/i.test(s)) return s;
  s = s.replace(/<(script|style|iframe|object|svg)\b[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, x) => `\n\n\`\`\`\n${x.replace(/<[^>]*>/g, '')}\n\`\`\`\n`);
  // eslint-disable-next-line no-control-regex -- control characters are matched on purpose
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => (/^(?:https?:\/\/|mailto:|\/(?!\/)|#)/i.test(href) && !/[\u0000-\u001f\\]/.test(href) ? `[${label.replace(/<[^>]*>/g, '')}](${href})` : label.replace(/<[^>]*>/g, '')));
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*').replace(/<(code)\b[^>]*>([\s\S]*?)<\/code>/gi, '`$2`');
  s = s.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n\n## $1\n\n').replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, x) => `\n> ${x.replace(/<[^>]*>/g, '').trim()}\n`);
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, x) => { const checked = /<input\b[^>]*type=["']checkbox["'][^>]*checked/i.test(x); const task = /<input\b[^>]*type=["']checkbox["']/i.test(x); return `\n- ${task ? (checked ? '☑ ' : '☐ ') : ''}${x.replace(/<input\b[^>]*>/gi, '').replace(/<[^>]*>/g, '').trim()}`; }).replace(/<\/(?:ul|ol)>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<hr\s*\/?>/gi, '\n---\n').replace(/<\/(?:p|div)>/gi, '\n\n').replace(/<[^>]*>/g, ' ');
  return s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const DEFAULT_SETTINGS = Object.freeze({
  'site.identity': { title: 'HAMXELL', description: 'HAMXELL is a living showcase of software, tools and experiments.', contactEmail: null, footerText: '', socialLinks: [], footerLinks: [{ label: 'Privacy', href: '/privacy' }, { label: 'Terms', href: '/terms' }, { label: 'Journal RSS', href: '/journal/rss.xml' }] },
  'site.navigation': { links: [{ label: 'Projects', href: '/projects' }, { label: 'Lab', href: '/lab' }, { label: 'Capabilities', href: '/capabilities' }, { label: 'Journal', href: '/journal' }, { label: 'Changelog', href: '/changelog' }, { label: 'About', href: '/about' }, { label: 'Contact', href: '/contact' }] },
  'site.theme': DEFAULT_THEME,
  'site.motion': { level: 'FULL' },
  'site.home': { heroEyebrow: 'HAMXELL', heroTitle: 'Not just a portfolio.', heroBody: 'A living showcase of software, tools and experiments, each shown with its honest status.', heroImageMediaId: null, heroImageAlt: 'HAMXELL featured visual', primaryActionLabel: 'Explore projects', primaryActionHref: '/projects', secondaryActionLabel: 'Visit the lab', secondaryActionHref: '/lab', sections: ['flagship', 'capabilities', 'lab', 'contact'].map((id) => ({ id, visible: true })) },
  'site.maintenance': { enabled: false, message: 'HAMXELL is upgrading — back shortly.' },
  'site.seo': { titleSuffix: '— HAMXELL', defaultDescription: '', defaultOgImageMediaId: null, faviconMediaId: null },
});

export function createCmsService({ db, cache, audit, config }) {
  const bustJournal = () => cache.invalidate(['journal']);
  const journalView = (j, full = false) => ({
    id: j.id, slug: j.slug, title: j.title, excerpt: j.excerpt, tags: j.tags, publishedAt: j.publishedAt?.toISOString() ?? null, readingMinutes: readingMinutes(j.body),
    reactions: { thumbsUp: j.thumbsUpCount, fire: j.fireCount }, ...(full ? { body: j.body } : {}),
  });
  const journalAdminView = (j) => ({ ...journalView(j, true), relatedProjectIds: j.relatedProjectIds, publicationStatus: j.publicationStatus, isPublished: j.isPublished, revision: j.revision, sourceNoteId: j.sourceNoteId, updatedAt: j.updatedAt.toISOString() });
  const published = and(eq(journalPosts.isPublished, true), isNull(journalPosts.deletedAt));

  // Readable by direct URL without a gate. UNLISTED is never listed, fed or put in the sitemap.
  const reachable = and(or(eq(journalPosts.isPublished, true), eq(journalPosts.publicationStatus, 'UNLISTED')), isNull(journalPosts.deletedAt));
  /** @param {Record<string, any>} input @param {string} current */
  const nextStatus = ({ publicationStatus, isPublished }, current) => publicationStatus ?? (isPublished === true ? 'PUBLISHED' : isPublished === false ? 'DRAFT' : current);
  const assertPublishable = (status, j) => {
    if (status !== 'DRAFT' && (!j.title.trim() || !(j.body ?? '').trim())) throw new AppError(422, 'NOT_PUBLISHABLE', 'A post needs a title and body before publishing', [{ path: 'body', message: 'required before publishing' }]);
  };

  async function relatedFor(j) {
    const ids = j.relatedProjectIds ?? [];
    const ps = ids.length ? await db.select({ id: projects.id, slug: projects.slug, name: projects.name, life: projects.lifecycleStatus }).from(projects).where(and(inArray(projects.id, ids), isNull(projects.deletedAt), eq(projects.publicationStatus, 'PUBLISHED'))) : [];
    const by = new Map(ps.map((p) => [p.id, p]));
    return ids.map((id) => by.get(id)).filter(Boolean).map((p) => ({ slug: p.slug, name: p.name, lifecycleStatus: p.life }));
  }
  const detailView = async (j) => ({ ...journalView(j, true), visibility: j.publicationStatus, relatedProjects: await relatedFor(j) });
  const previewSig = (id, exp, sessionId) => hmac(config.SERVER_SECRET, `preview.journal.${id}.${exp}.${sessionId}`);
  const sitePreviewSig = (payload) => hmac(config.SERVER_SECRET, `preview.site.${payload}`);

  async function recordJournalRevision(j, actor, reason) {
    await db.insert(revisions).values({ entityType: 'journal_post', entityId: j.id, revision: j.revision, snapshot: { title: j.title, excerpt: j.excerpt, body: j.body, tags: j.tags, slug: j.slug, relatedProjectIds: j.relatedProjectIds, publicationStatus: j.publicationStatus }, reason, actorUserId: actor ?? null });
  }

  async function assertJournalImages(body = '') {
    const ids = [...new Set(journalImageIds(body))];
    if (!ids.length) return;
    const rows = await db.select({ id: media.id, kind: media.kind, isPrivate: media.isPrivate, processingStatus: media.processingStatus })
      .from(media).where(and(inArray(media.id, ids), isNull(media.deletedAt)));
    if (rows.length !== ids.length || rows.some((m) => m.kind !== 'IMAGE' || m.isPrivate || m.processingStatus !== 'READY')) {
      throw new AppError(422, 'VALIDATION_FAILED', 'Journal images must be ready, public image uploads', [{ path: 'body', message: 'remove invalid, private or unprocessed image references' }]);
    }
  }

  const svc = {
    /** @param {{ cursor?: string, limit?: number, tag?: string }} [opts] */
    async journalList({ cursor, limit, tag } = {}) {
      const n = Math.min(Math.max(Number(limit) || 10, 1), 50);
      return cache.remember(`journal:${n}:${cursor ?? ''}:${tag ?? ''}`, ['journal'], async () => {
        const conds = [published];
        if (tag) conds.push(sql`${journalPosts.tags} @> ${JSON.stringify([tag])}::jsonb`);
        if (cursor) { const [at, id] = dec(cursor); conds.push(sql`(${journalPosts.publishedAt}, ${journalPosts.id}) < (${at}::timestamptz, ${id}::uuid)`); }
        const rows = await db.select().from(journalPosts).where(and(...conds)).orderBy(desc(journalPosts.publishedAt), desc(journalPosts.id)).limit(n + 1);
        const page = rows.slice(0, n); const last = page.at(-1);
        return { items: page.map((j) => journalView(j)), nextCursor: rows.length > n ? enc([last.publishedAt.toISOString(), last.id]) : null };
      });
    },
    async journalGet(slug) {
      return cache.remember(`journal:post:${slug}`, ['journal', 'projects'], async () => {
        const [j] = await db.select().from(journalPosts).where(and(eq(journalPosts.slug, slug), reachable));
        return j ? detailView(j) : null;
      });
    },
    /** Callers must have verified a restricted-gate grant. Never cached. */
    async journalGetRestricted(slug) {
      const [j] = await db.select().from(journalPosts).where(and(eq(journalPosts.slug, slug), eq(journalPosts.publicationStatus, 'RESTRICTED'), isNull(journalPosts.deletedAt)));
      return j ? detailView(j) : null;
    },
    journalPreviewLink(id, sessionId, ttlMs = 10 * 60_000) {
      const exp = Date.now() + ttlMs;
      return { url: `/preview/journal/${id}?exp=${exp}&sig=${previewSig(id, exp, sessionId)}`, expiresAt: new Date(exp).toISOString() };
    },
    /** The saved post in any state, for an unexpired signature issued to this same session. */
    async journalPreview(id, exp, sig, sessionId) {
      if (!sessionId || !(Number(exp) > Date.now()) || !timingSafeEqualStr(previewSig(id, exp, sessionId), String(sig))) throw notFound('preview');
      const [j] = await db.select().from(journalPosts).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt)));
      if (!j) throw notFound('preview');
      return detailView(j);
    },
    async journalFeed(n = 20) {
      return cache.remember('journal:feed', ['journal'], async () => (await db.select().from(journalPosts).where(published).orderBy(desc(journalPosts.publishedAt), desc(journalPosts.id)).limit(n)).map((j) => journalView(j)));
    },
    /** @param {{ q?: string, status?: string, sort?: string }} [query] */
    async journalAdminList({ q, status, sort = 'updated' } = {}) {
      const conds = [isNull(journalPosts.deletedAt)];
      if (status) conds.push(eq(journalPosts.publicationStatus, status));
      if (q) {
        const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
        conds.push(or(ilike(journalPosts.title, like), ilike(journalPosts.slug, like), ilike(journalPosts.excerpt, like), ilike(sql`${journalPosts.tags}::text`, like)));
      }
      const order = sort === 'title' ? [asc(journalPosts.title)] : sort === 'published' ? [sql`${journalPosts.publishedAt} desc nulls last`] : [desc(journalPosts.updatedAt)];
      return (await db.select().from(journalPosts).where(and(...conds)).orderBy(...order, desc(journalPosts.id)).limit(200)).map(journalAdminView);
    },
    async journalTrashList() {
      return (await db.select().from(journalPosts).where(sql`${journalPosts.deletedAt} is not null`).orderBy(desc(journalPosts.deletedAt)).limit(200)).map(journalAdminView);
    },
    async journalAdminGet(id) { const [j] = await db.select().from(journalPosts).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt))); if (!j) throw notFound('post'); return journalAdminView(j); },
    async journalCreate(input, actor, extra = {}) {
      await svc.assertProjects(input.relatedProjectIds);
      await assertJournalImages(input.body);
      const status = nextStatus(input, 'DRAFT');
      assertPublishable(status, input);
      try {
        const [j] = await db.insert(journalPosts).values({ ...input, publicationStatus: status, isPublished: status === 'PUBLISHED', publishedAt: status === 'DRAFT' ? null : new Date(), ...extra }).returning();
        await recordJournalRevision(j, actor, 'created');
        await audit({ actorUserId: actor, action: 'journal.create', entityType: 'journal_post', entityId: j.id }); await bustJournal();
        return journalAdminView(j);
      } catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'A post with this slug already exists'); throw e; }
    },
    async journalUpdate(id, { expectedRevision, ...patch }, actor) {
      if (patch.relatedProjectIds) await svc.assertProjects(patch.relatedProjectIds);
      if (patch.body !== undefined) await assertJournalImages(patch.body);
      const [cur] = await db.select().from(journalPosts).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt))); if (!cur) throw notFound('post');
      if (patch.slug && patch.slug !== cur.slug && cur.publishedAt) throw conflict('SLUG_LOCKED', 'Slug cannot change after first publication');
      const status = nextStatus(patch, cur.publicationStatus);
      assertPublishable(status, { ...cur, ...patch });
      const now = new Date();
      /** @type {any} */
      const set = { ...patch, publicationStatus: status, isPublished: status === 'PUBLISHED', revision: sql`${journalPosts.revision} + 1`, updatedAt: now };
      if (status !== 'DRAFT' && !cur.publishedAt) set.publishedAt = now;
      let rows;
      try { rows = await db.update(journalPosts).set(set).where(and(eq(journalPosts.id, id), eq(journalPosts.revision, expectedRevision), isNull(journalPosts.deletedAt))).returning(); }
      catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'A post with this slug already exists'); throw e; }
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Post was modified by someone else', { currentRevision: cur.revision });
      const reason = status === cur.publicationStatus ? '' : status === 'PUBLISHED' ? 'published' : status === 'DRAFT' ? 'unpublished' : status.toLowerCase();
      await recordJournalRevision(rows[0], actor, reason);
      await audit({ actorUserId: actor, action: 'journal.update', entityType: 'journal_post', entityId: id, metadata: { fields: Object.keys(patch) } }); await bustJournal();
      return journalAdminView(rows[0]);
    },
    async journalDelete(id, actor) {
      const [current] = await db.select().from(journalPosts).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt)));
      if (!current) throw notFound('post');
      await db.update(journalPosts).set({ deletedAt: new Date(), isPublished: false, revision: sql`${journalPosts.revision} + 1`, updatedAt: new Date() }).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt)));
      await audit({ actorUserId: actor, action: 'journal.delete', entityType: 'journal_post', entityId: id }); await bustJournal();
    },
    async journalRestoreDeleted(id, actor) {
      const [current] = await db.select().from(journalPosts).where(and(eq(journalPosts.id, id), sql`${journalPosts.deletedAt} is not null`));
      if (!current) throw notFound('deleted post');
      const status = current.publicationStatus ?? 'DRAFT';
      assertPublishable(status, current);
      await assertJournalImages(current.body);
      const rows = await db.update(journalPosts).set({ deletedAt: null, isPublished: status === 'PUBLISHED', revision: sql`${journalPosts.revision} + 1`, updatedAt: new Date() })
        .where(and(eq(journalPosts.id, id), sql`${journalPosts.deletedAt} is not null`)).returning();
      if (!rows.length) throw conflict('RESTORE_CONFLICT', 'Post changed while it was being restored');
      await recordJournalRevision(rows[0], actor, 'restored from trash');
      await audit({ actorUserId: actor, action: 'journal.restore_deleted', entityType: 'journal_post', entityId: id }); await bustJournal();
      return journalAdminView(rows[0]);
    },
    async journalRestoreRevision(id, revisionId, expectedRevision, actor) {
      const [current] = await db.select().from(journalPosts).where(and(eq(journalPosts.id, id), isNull(journalPosts.deletedAt)));
      if (!current) throw notFound('post');
      const [target] = await db.select().from(revisions).where(and(eq(revisions.id, revisionId), eq(revisions.entityType, 'journal_post'), eq(revisions.entityId, id)));
      if (!target) throw notFound('revision');
      const snapshot = target.snapshot ?? {};
      const status = snapshot.publicationStatus ?? (snapshot.isPublished ? 'PUBLISHED' : 'DRAFT');
      const restored = { title: snapshot.title, excerpt: snapshot.excerpt ?? '', body: snapshot.body ?? '', tags: snapshot.tags ?? [], slug: snapshot.slug, relatedProjectIds: snapshot.relatedProjectIds ?? [], publicationStatus: status };
      if (!restored.title || !restored.slug) throw new AppError(422, 'INVALID_REVISION', 'This saved revision cannot be restored');
      assertPublishable(status, restored); await svc.assertProjects(restored.relatedProjectIds); await assertJournalImages(restored.body);
      const rows = await db.update(journalPosts).set({ ...restored, isPublished: status === 'PUBLISHED', revision: sql`${journalPosts.revision} + 1`, updatedAt: new Date(), ...(status !== 'DRAFT' && !current.publishedAt ? { publishedAt: new Date() } : {}) })
        .where(and(eq(journalPosts.id, id), eq(journalPosts.revision, expectedRevision), isNull(journalPosts.deletedAt))).returning();
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Post was modified by someone else', { currentRevision: current.revision });
      await recordJournalRevision(rows[0], actor, `restored revision ${target.revision}`);
      await audit({ actorUserId: actor, action: 'journal.restore_revision', entityType: 'journal_post', entityId: id, metadata: { sourceRevision: target.revision } }); await bustJournal();
      return journalAdminView(rows[0]);
    },
    async journalRevisions(id) {
      return (await db.select().from(revisions).where(and(eq(revisions.entityType, 'journal_post'), eq(revisions.entityId, id))).orderBy(desc(revisions.createdAt), desc(revisions.revision))).map((r) => ({ id: r.id, revision: r.revision, reason: r.reason, createdAt: r.createdAt.toISOString(), snapshot: r.snapshot }));
    },
    async promotionImageCandidates(noteId) {
      const [n] = await db.select({ id: vaultNotes.id, body: vaultNotes.body }).from(vaultNotes).where(and(eq(vaultNotes.id, noteId), isNull(vaultNotes.deletedAt)));
      if (!n) throw notFound('note');
      const safeBody = richHtmlToMarkdown(n.body).replace(/```[\s\S]*?```|`[^`\n]+`/g, '');
      const refs = [...new Map([...safeBody.matchAll(new RegExp(JOURNAL_IMAGE.source, 'gi'))].map((m) => [m[2].toLowerCase(), { id: m[2].toLowerCase(), alt: m[1] }])).values()];
      if (!refs.length) return { items: [], excludedCount: 0 };
      const rows = await db.select({ id: media.id, kind: media.kind, isPrivate: media.isPrivate, processingStatus: media.processingStatus, deletedAt: media.deletedAt })
        .from(media).where(inArray(media.id, refs.map((r) => r.id)));
      const byId = new Map(rows.map((m) => [m.id, m]));
      const items = refs.map((ref) => {
        const m = byId.get(ref.id);
        const eligible = !!m && !m.deletedAt && m.kind === 'IMAGE' && !m.isPrivate && m.processingStatus === 'READY';
        return { ...ref, eligible, reason: eligible ? null : !m || m.deletedAt ? 'missing or deleted' : m.isPrivate ? 'private media' : m.kind !== 'IMAGE' ? 'not an image' : 'not ready' };
      });
      return { items, excludedCount: items.filter((x) => !x.eligible).length };
    },
    async promoteNote(noteId, actor, selectedMediaIds = []) {
      const [n] = await db.select().from(vaultNotes).where(and(eq(vaultNotes.id, noteId), isNull(vaultNotes.deletedAt))); if (!n) throw notFound('note');
      const markdownBody = richHtmlToMarkdown(n.body);
      const candidates = [...new Set(journalImageIds(markdownBody))];
      const selected = [...new Set((selectedMediaIds ?? []).map((id) => String(id).toLowerCase()))];
      if (selected.some((id) => !candidates.includes(String(id).toLowerCase()))) throw new AppError(422, 'VALIDATION_FAILED', 'Only image references already present in this note can be promoted', [{ path: 'mediaIds', message: 'image reference is not part of this note' }]);
      if (selected.length) {
        const rows = await db.select({ id: media.id, kind: media.kind, isPrivate: media.isPrivate, processingStatus: media.processingStatus })
          .from(media).where(and(inArray(media.id, selected), isNull(media.deletedAt)));
        if (rows.length !== selected.length || rows.some((m) => m.kind !== 'IMAGE' || m.isPrivate || m.processingStatus !== 'READY')) {
          throw new AppError(422, 'VALIDATION_FAILED', 'Selected Vault images must be ready, public image uploads', [{ path: 'mediaIds', message: 'private, deleted, non-image or unprocessed media cannot be promoted' }]);
        }
      }
      // Preserve code examples literally, but remove image embeds the owner did not explicitly select.
      const code = [];
      let body = markdownBody.replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => { const key = `\u0000CODE${code.length}\u0000`; code.push(m); return key; });
      body = body.replace(JOURNAL_IMAGE, (match, _alt, id) => selected.includes(id.toLowerCase()) ? match : '');
      // eslint-disable-next-line no-control-regex -- control characters are matched on purpose
      body = body.replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => code[Number(i)]);
      let stripped = 0;
      body = body.split('\n').filter((line) => {
        if (ENV_LINE.test(line) || /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key)\s*[:=]\s*\S+/i.test(line)) { stripped++; return false; }
        return true;
      }).join('\n').trim();
      await assertJournalImages(body);
      const base = n.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'note';
      for (let i = 1; i <= 20; i++) {
        try {
          const post = await svc.journalCreate({ slug: i === 1 ? base : `${base}-${i}`, title: n.title.slice(0, 160), excerpt: '', body, tags: [] }, actor, { sourceNoteId: n.id });
          return { post, strippedLines: stripped, promotedImages: selected.length, excludedImages: Math.max(0, candidates.length - selected.length) };
        } catch (e) { if (!(e instanceof AppError) || e.code !== 'SLUG_TAKEN') throw e; }
      }
      throw conflict('SLUG_TAKEN', 'Could not find a free slug');
    },

    async pageGet(key) {
      return cache.remember(`page:${key}`, ['pages'], async () => {
        const [p] = await db.select().from(pages).where(and(eq(pages.key, key), eq(pages.isPublished, true)));
        return p ? { key: p.key, title: p.title, summary: p.summary, body: p.body, updatedAt: p.updatedAt.toISOString() } : null;
      });
    },
    async pageAdminList() { return (await db.select().from(pages)).map((p) => ({ key: p.key, title: p.title, summary: p.summary, body: p.body, isPublished: p.isPublished, revision: p.revision, updatedAt: p.updatedAt.toISOString() })); },
    async pageRevisions(key) {
      const [page] = await db.select({ id: pages.id }).from(pages).where(eq(pages.key, key));
      if (!page) return [];
      return (await db.select().from(revisions).where(and(eq(revisions.entityType, 'page'), eq(revisions.entityId, page.id))).orderBy(desc(revisions.createdAt), desc(revisions.revision)))
        .map((r) => ({ id: r.id, revision: r.revision, reason: r.reason, createdAt: r.createdAt.toISOString(), snapshot: r.snapshot }));
    },
    async pageRestoreRevision(key, revisionId, expectedRevision, actor) {
      const [current] = await db.select().from(pages).where(eq(pages.key, key)); if (!current) throw notFound('page');
      const [target] = await db.select().from(revisions).where(and(eq(revisions.id, revisionId), eq(revisions.entityType, 'page'), eq(revisions.entityId, current.id)));
      if (!target) throw notFound('revision');
      const snapshot = target.snapshot ?? {};
      if (!String(snapshot.title ?? '').trim()) throw new AppError(422, 'INVALID_REVISION', 'This saved page revision cannot be restored');
      const rows = await db.update(pages).set({ title: snapshot.title, summary: snapshot.summary ?? '', body: snapshot.body ?? '', isPublished: !!snapshot.isPublished, revision: sql`${pages.revision} + 1`, updatedAt: new Date() })
        .where(and(eq(pages.id, current.id), eq(pages.revision, expectedRevision))).returning();
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Page was modified by someone else', { currentRevision: current.revision });
      const row = rows[0];
      await db.insert(revisions).values({ entityType: 'page', entityId: row.id, revision: row.revision, snapshot: { title: row.title, summary: row.summary, body: row.body, isPublished: row.isPublished }, reason: `restored revision ${target.revision}`, actorUserId: actor });
      await audit({ actorUserId: actor, action: 'page.restore_revision', entityType: 'page', entityId: row.id, metadata: { key, sourceRevision: target.revision } }); await cache.invalidate(['pages']);
      return { key: row.key, title: row.title, summary: row.summary, body: row.body, isPublished: row.isPublished, revision: row.revision };
    },
    async pageUpsert(key, { expectedRevision, ...input }, actor) {
      const [cur] = await db.select().from(pages).where(eq(pages.key, key));
      let row;
      if (!cur) { [row] = await db.insert(pages).values({ key, ...input }).returning(); }
      else {
        if (expectedRevision === undefined) throw new AppError(422, 'VALIDATION_FAILED', 'expectedRevision is required to edit an existing page', [{ path: 'expectedRevision', message: 'required' }]);
        const rows = await db.update(pages).set({ ...input, revision: sql`${pages.revision} + 1`, updatedAt: new Date() }).where(and(eq(pages.key, key), eq(pages.revision, expectedRevision))).returning();
        if (!rows.length) throw conflict('REVISION_CONFLICT', 'Page was modified by someone else', { currentRevision: cur.revision });
        row = rows[0];
      }
      await db.insert(revisions).values({ entityType: 'page', entityId: row.id, revision: row.revision, snapshot: { title: row.title, summary: row.summary, body: row.body, isPublished: row.isPublished }, actorUserId: actor });
      await audit({ actorUserId: actor, action: 'page.save', entityType: 'page', entityId: row.id, metadata: { key } }); await cache.invalidate(['pages']);
      return { key: row.key, title: row.title, summary: row.summary, body: row.body, isPublished: row.isPublished, revision: row.revision };
    },

    async capabilitiesPublic() {
      return cache.remember('capabilities:public', ['capabilities', 'projects'], async () => {
        const rows = await db.select().from(capabilities).where(eq(capabilities.isVisible, true)).orderBy(capabilities.position, capabilities.name);
        const ids = [...new Set(rows.flatMap((r) => r.projectIds))];
        const ps = ids.length ? await db.select({ id: projects.id, slug: projects.slug, name: projects.name, life: projects.lifecycleStatus }).from(projects).where(and(inArray(projects.id, ids), isNull(projects.deletedAt), eq(projects.publicationStatus, 'PUBLISHED'))) : [];
        const by = new Map(ps.map((p) => [p.id, p]));
        return rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, summary: r.summary, evidence: r.evidence,
          projects: r.projectIds.map((id) => by.get(id)).filter(Boolean).map((p) => ({ slug: p.slug, name: p.name, lifecycleStatus: p.life })) }));
      });
    },
    async capabilitiesAdmin() { return (await db.select().from(capabilities).orderBy(capabilities.position, capabilities.name)).map((c) => ({ ...c, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() })); },
    async assertProjects(ids) {
      if (!ids?.length) return;
      const rows = await db.select({ id: projects.id }).from(projects).where(and(inArray(projects.id, ids), isNull(projects.deletedAt)));
      if (rows.length !== new Set(ids).size) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown supporting project', [{ path: 'projectIds', message: 'unknown project' }]);
    },
    async capabilityCreate(input, actor) {
      await svc.assertProjects(input.projectIds);
      try {
        const [c] = await db.insert(capabilities).values(input).returning();
        await audit({ actorUserId: actor, action: 'capability.create', entityType: 'capability', entityId: c.id }); await cache.invalidate(['capabilities']); return c;
      } catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'A capability with this slug already exists'); throw e; }
    },
    async capabilityUpdate(id, { expectedRevision, ...patch }, actor) {
      const [cur] = await db.select().from(capabilities).where(eq(capabilities.id, id)); if (!cur) throw notFound('capability');
      if (patch.projectIds) await svc.assertProjects(patch.projectIds);
      let rows;
      try { rows = await db.update(capabilities).set({ ...patch, revision: sql`${capabilities.revision} + 1`, updatedAt: new Date() }).where(and(eq(capabilities.id, id), eq(capabilities.revision, expectedRevision))).returning(); }
      catch (e) { if (pgCode(e) === '23505') throw conflict('SLUG_TAKEN', 'A capability with this slug already exists'); throw e; }
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Capability was modified by someone else', { currentRevision: cur.revision });
      await audit({ actorUserId: actor, action: 'capability.update', entityType: 'capability', entityId: id }); await cache.invalidate(['capabilities']); return rows[0];
    },
    async capabilityDelete(id, actor) {
      const rows = await db.delete(capabilities).where(eq(capabilities.id, id)).returning({ id: capabilities.id }); if (!rows.length) throw notFound('capability');
      await audit({ actorUserId: actor, action: 'capability.delete', entityType: 'capability', entityId: id }); await cache.invalidate(['capabilities']);
    },

    async settingGet(key) {
      const [r] = await db.select().from(siteSettings).where(eq(siteSettings.key, key));
      // A theme is one word; older rows hold a colour object, which reads as the default and stays stored until the next save.
      if (key === 'site.theme') return normalizeTheme(r?.value);
      const value = { ...DEFAULT_SETTINGS[key], ...r?.value };
      // Old rows gain newly introduced defaults; invalid stored configuration never breaks the public site.
      const parsed = SETTING_SCHEMAS[key].safeParse(value);
      return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS[key] };
    },
    async publicSite() {
      return cache.remember('settings:public', ['settings'], async () => {
        const out = {}; for (const k of SETTING_KEYS) out[k.replace('site.', '')] = await svc.settingGet(k);
        return out;
      });
    },
    async sitePreviewLink(input, sessionId, ttlMs = 10 * 60_000) {
      if (!sessionId || !input || typeof input !== 'object' || Array.isArray(input)) throw new AppError(422, 'VALIDATION_FAILED', 'Preview settings are required');
      const unknown = Object.keys(input).filter((key) => !SETTING_KEYS.includes(key));
      if (unknown.length) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown site settings cannot be previewed', unknown.map((key) => ({ path: `settings.${key}`, message: 'unknown setting' })));
      const values = {};
      for (const key of SETTING_KEYS) {
        const candidate = Object.hasOwn(input, key) ? input[key] : await svc.settingGet(key);
        const parsed = SETTING_SCHEMAS[key].safeParse(candidate);
        if (!parsed.success) throw new AppError(422, 'VALIDATION_FAILED', 'Preview settings are invalid', parsed.error.issues.map((i) => ({ path: `settings.${key}.${i.path.join('.')}`, message: i.message })));
        values[key.replace('site.', '')] = parsed.data;
      }
      const imageIds = [values.home.heroImageMediaId, values.seo.defaultOgImageMediaId, values.seo.faviconMediaId].filter(Boolean);
      if (imageIds.length) {
        const rows = await db.select({ id: media.id, kind: media.kind, isPrivate: media.isPrivate, processingStatus: media.processingStatus }).from(media)
          .where(and(inArray(media.id, imageIds), isNull(media.deletedAt)));
        if (rows.length !== new Set(imageIds).size || rows.some((m) => m.kind !== 'IMAGE' || m.isPrivate || m.processingStatus !== 'READY')) {
          throw new AppError(422, 'VALIDATION_FAILED', 'Preview images must be ready, public image uploads', [{ path: 'settings.site.home.heroImageMediaId', message: 'choose ready public image media' }]);
        }
      }
      const payload = enc({ exp: Date.now() + ttlMs, sessionId, values });
      return { url: `/?preview=${encodeURIComponent(`${payload}.${sitePreviewSig(payload)}`)}`, expiresAt: new Date(Date.now() + ttlMs).toISOString() };
    },
    async sitePreview(token, sessionId) {
      const [payload, signature, extra] = String(token ?? '').split('.');
      if (!payload || !signature || extra || !sessionId || !timingSafeEqualStr(sitePreviewSig(payload), signature)) throw notFound('preview');
      let data; try { data = dec(payload); } catch { throw notFound('preview'); }
      if (!data || data.sessionId !== sessionId || !(Number(data.exp) > Date.now()) || !data.values || typeof data.values !== 'object') throw notFound('preview');
      return data.values;
    },
    sitePreviewMediaCookie(token, sessionId) {
      const [payload, signature, extra] = String(token ?? '').split('.');
      if (!payload || !signature || extra || !sessionId || !timingSafeEqualStr(sitePreviewSig(payload), signature)) return null;
      let data; try { data = dec(payload); } catch { return null; }
      if (!data || data.sessionId !== sessionId || !(Number(data.exp) > Date.now()) || !data.values) return null;
      const ids = [...new Set([data.values.home?.heroImageMediaId, data.values.seo?.defaultOgImageMediaId, data.values.seo?.faviconMediaId].filter(Boolean).map((id) => String(id).toLowerCase()))];
      if (!ids.length) return null;
      const list = ids.join(',');
      const sig = hmac(config.SERVER_SECRET, `preview.site.media.${sessionId}.${data.exp}.${list}`);
      return { value: `${data.exp}.${list}.${sig}`, expiresAt: new Date(Number(data.exp)).toISOString() };
    },
    sitePreviewMediaValid(cookieValue, sessionId, mediaId) {
      const [exp, list, signature, extra] = String(cookieValue ?? '').split('.');
      if (!exp || !list || !signature || extra || !sessionId || !(Number(exp) > Date.now())) return false;
      if (!list.split(',').includes(String(mediaId).toLowerCase())) return false;
      const expected = hmac(config.SERVER_SECRET, `preview.site.media.${sessionId}.${exp}.${list}`);
      return timingSafeEqualStr(expected, signature);
    },
    async settingsAdmin() {
      const out = {}; for (const k of SETTING_KEYS) out[k] = await svc.settingGet(k);
      const [gh] = await db.select({ k: siteSettings.key }).from(siteSettings).where(eq(siteSettings.key, 'integration.github'));
      const [em] = await db.select().from(siteSettings).where(eq(siteSettings.key, 'integration.email'));
      const [aiRow] = await db.select({ k: siteSettings.key }).from(siteSettings).where(eq(siteSettings.key, 'integration.ai'));
      return { settings: out, integrations: { githubConfigured: !!gh, aiConfigured: !!aiRow, email: em ? { configured: true, provider: em.value.provider, fromEmail: em.value.fromEmail, fromName: em.value.fromName } : { configured: false } } };
    },
    async settingWrite(key, value, actor) {
      const parsed = SETTING_SCHEMAS[key].safeParse(value);
      if (!parsed.success) throw new AppError(422, 'VALIDATION_FAILED', 'Request validation failed', parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })));
      const imageIds = [parsed.data.defaultOgImageMediaId, parsed.data.faviconMediaId, parsed.data.heroImageMediaId].filter(Boolean);
      if (['site.seo', 'site.home'].includes(key) && imageIds.length) {
        const rows = await db.select({ id: media.id, kind: media.kind, isPrivate: media.isPrivate, processingStatus: media.processingStatus }).from(media)
          .where(and(inArray(media.id, imageIds), isNull(media.deletedAt)));
        if (rows.length !== new Set(imageIds).size || rows.some((m) => m.kind !== 'IMAGE' || m.isPrivate || m.processingStatus !== 'READY')) {
          throw new AppError(422, 'VALIDATION_FAILED', 'Site images must be ready, public image uploads', [{ path: key === 'site.home' ? 'value.heroImageMediaId' : 'value.defaultOgImageMediaId', message: 'choose a ready public image' }]);
        }
      }
      const [prev] = await db.select().from(siteSettings).where(eq(siteSettings.key, key));
      await db.transaction(async (tx) => {
        {
          await tx.insert(siteConfigSnapshots).values({ scope: key, snapshot: prev?.value ?? DEFAULT_SETTINGS[key] });
          await tx.execute(sql`delete from site_config_snapshots where scope = ${key} and id not in (select id from site_config_snapshots where scope = ${key} order by created_at desc limit ${SNAPSHOT_KEEP})`);
        }
        await tx.insert(siteSettings).values({ key, value: parsed.data }).onConflictDoUpdate({ target: siteSettings.key, set: { value: parsed.data, updatedAt: new Date() } });
      });
      await audit({ actorUserId: actor, action: 'settings.write', entityType: 'setting', entityId: key });
      await cache.invalidate(['settings']);
      return parsed.data;
    },
    async settingSnapshots(key) { return (await db.select().from(siteConfigSnapshots).where(eq(siteConfigSnapshots.scope, key)).orderBy(desc(siteConfigSnapshots.createdAt))).map((s) => ({ id: s.id, createdAt: s.createdAt.toISOString(), snapshot: s.snapshot })); },
    async settingRollback(key, snapshotId, actor) {
      const [s] = await db.select().from(siteConfigSnapshots).where(and(eq(siteConfigSnapshots.id, snapshotId), eq(siteConfigSnapshots.scope, key))); if (!s) throw notFound('snapshot');
      return svc.settingWrite(key, key === 'site.theme' ? normalizeTheme(s.snapshot) : s.snapshot, actor);
    },
    async maintenance() { return (await svc.publicSite()).maintenance; },

    async secretSet(key, payload, actor) {
      const value = { ...payload.public, enc: encrypt(JSON.stringify(payload.secret), config.MASTER_ENCRYPTION_KEY) };
      await db.insert(siteSettings).values({ key, value }).onConflictDoUpdate({ target: siteSettings.key, set: { value, updatedAt: new Date() } });
      await audit({ actorUserId: actor, action: 'secret.set', entityType: 'integration', entityId: key });
    },
    async secretGet(key) {
      const [r] = await db.select().from(siteSettings).where(eq(siteSettings.key, key)); if (!r?.value?.enc) return null;
      return { public: Object.fromEntries(Object.entries(r.value).filter(([k]) => k !== 'enc')), secret: JSON.parse(decrypt(r.value.enc, config.MASTER_ENCRYPTION_KEY)) };
    },
    async secretClear(key, actor) {
      const rows = await db.delete(siteSettings).where(eq(siteSettings.key, key)).returning({ k: siteSettings.key }); if (!rows.length) throw notFound('integration');
      await audit({ actorUserId: actor, action: 'secret.clear', entityType: 'integration', entityId: key });
    },
  };
  return svc;
}
