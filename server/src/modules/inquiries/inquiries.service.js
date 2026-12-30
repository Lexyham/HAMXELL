import crypto from 'node:crypto';
import sharp from 'sharp';
import { and, eq, desc, sql, ilike, or, lte, isNotNull, inArray, ne, getTableColumns } from 'drizzle-orm';
import { contactMessages, inquiryNotes, inquiryEvents, inquiryAttachments, projects } from '../../database/schema.js';
import { AppError, notFound, conflict } from '../../core/errors.js';
import { sha256 } from '../../core/crypto.js';
import { INQUIRY_STATUS } from '../../../../shared/constants/enums.js';
import { sniffImage, validatePdf, validateText, FileRejected } from '../media/validators.js';
import { safeName } from '../media/media.service.js';
import { createScanner } from './scanner.js';

export const ATTACHMENT_TYPES_LABEL = 'PNG, JPEG, WebP, PDF, TXT, MD or CSV';
const TEXT_EXT = new Set(['txt', 'md', 'csv']);
const MAX_DIM = 8000;
const mb = (n) => `${Math.round((n / 1048576) * 10) / 10} MB`;

/**
 * Inquiry attachments (blueprint 4.1). A file is accepted only if its bytes match an allow-listed type, it passes the
 * scan, and (for images) it survives a re-encode that drops all metadata. Stored under a private prefix, never in `media`.
 */
export function createInquiriesService({ db, projects: projectsSvc, audit, storage = null, scanner = createScanner(), limits: lim = {} }) {
  const limits = { maxFiles: 3, maxBytes: 5 * 1024 * 1024, ...lim };
  const reject = (message) => new AppError(422, 'VALIDATION_FAILED', message);

  async function prepareOne({ name, bytes }) {
    if (!bytes.length) throw reject('The file is empty');
    if (bytes.length > limits.maxBytes) throw reject(`The file is larger than ${mb(limits.maxBytes)}`);
    const ext = (String(name).split('.').pop() ?? '').toLowerCase();
    let kind; let mimeType; let data = bytes; let finalName = safeName(name, 'attachment');
    const img = sniffImage(bytes);
    if (img) { kind = 'IMAGE'; mimeType = 'image/webp'; }
    else if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') { kind = 'DOCUMENT'; mimeType = 'application/pdf'; }
    else if (TEXT_EXT.has(ext)) { kind = 'TEXT'; mimeType = 'text/plain'; }
    else throw reject(`This file type is not accepted. Allowed: ${ATTACHMENT_TYPES_LABEL}`);
    try {
      if (kind === 'DOCUMENT') validatePdf(bytes);
      if (kind === 'TEXT') validateText(bytes);
    } catch (e) { if (e instanceof FileRejected) throw reject(e.message); throw e; }
    const verdict = await scanner.scan(bytes);
    if (verdict.status === 'ERROR') throw new AppError(503, 'SCAN_UNAVAILABLE', 'Attachments cannot be checked right now. Please try again shortly or send the message without them.');
    if (verdict.clamavSkipped) await audit({ action: 'inquiry.attachment_scan_skipped', entityType: 'inquiry', metadata: { name: finalName, engine: 'clamav', reason: verdict.skipReason } });
    if (verdict.status !== 'CLEAN') {
      await audit({ action: 'inquiry.attachment_rejected', entityType: 'inquiry', metadata: { name: finalName, signature: verdict.signature ?? null, engine: verdict.engine } });
      throw reject('The file was rejected by the security scan');
    }
    if (kind === 'IMAGE') {
      try {
        const image = sharp(bytes, { limitInputPixels: MAX_DIM * MAX_DIM, failOn: 'error' });
        const meta = await image.metadata();
        if (!meta.width || !meta.height || meta.width > MAX_DIM || meta.height > MAX_DIM) throw new Error('dimensions');
        data = await image.rotate().resize({ width: 2400, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      } catch { throw reject('The image could not be read or is too large in pixels'); }
      finalName = `${finalName.replace(/\.[^.]*$/, '') || 'image'}.webp`;
    }
    return { originalName: finalName, mimeType, kind, bytes: data, sha256: sha256(data), scanEngine: verdict.engine };
  }

  async function prepare(files) {
    if (!files.length) return [];
    if (!storage) throw new AppError(415, 'ATTACHMENTS_DISABLED', 'Attachments are not available');
    if (files.length > limits.maxFiles) throw new AppError(422, 'VALIDATION_FAILED', `At most ${limits.maxFiles} attachments`, [{ path: 'attachments', message: `at most ${limits.maxFiles} files` }]);
    const out = []; const issues = [];
    for (const [i, f] of files.entries()) {
      try { out.push(await prepareOne(f)); }
      catch (e) { if (e instanceof AppError && e.status === 422) issues.push({ path: `attachments.${i}`, message: e.message }); else throw e; }
    }
    if (issues.length) throw new AppError(422, 'VALIDATION_FAILED', 'Some attachments were rejected', issues);
    return out;
  }

  const ev = (inquiryId, type, metadata = {}) => db.insert(inquiryEvents).values({ inquiryId, type, metadata });
  const row = async (id) => { const [r] = await db.select().from(contactMessages).where(eq(contactMessages.id, id)); if (!r) throw notFound('inquiry'); return r; };
  const view = (r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), followUpAt: r.followUpAt?.toISOString() ?? null, repliedAt: r.repliedAt?.toISOString() ?? null });

  return {
    async submit(input, { includeRestricted = false, files = [] } = {}) {
      if (input.website) return { accepted: true, id: null };
      let project = null;
      if (input.projectId) {
        [project] = await projectsSvc.getPublicByIds([input.projectId], { includeRestricted });
        if (!project) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown project', [{ path: 'projectId', message: 'project is not available' }]);
      }
      const starred = (await projectsSvc.getPublicByIds([...new Set(input.starredProjectIds)], { includeRestricted })).map((p) => p.id);
      const prepared = await prepare(files);
      const inquiryId = crypto.randomUUID();
      const rows = prepared.map((a) => { const id = crypto.randomUUID(); return { ...a, id, storageKey: `inquiry-attachments/${inquiryId}/${id}` }; });
      const stored = [];
      let r;
      try {
        for (const a of rows) { await storage.put(a.storageKey, a.bytes); stored.push(a.storageKey); }
        r = await db.transaction(async (tx) => {
          const [inq] = await tx.insert(contactMessages).values({
            id: inquiryId, name: input.name, email: input.email.toLowerCase(), message: input.message, requirements: input.requirements, projectId: project?.id ?? null,
            projectName: project?.name ?? null, projectUrl: project ? `/projects/${project.slug}` : null, starredProjectIds: starred, source: input.source,
          }).returning();
          if (rows.length) await tx.insert(inquiryAttachments).values(rows.map((a) => ({ id: a.id, inquiryId, originalName: a.originalName, mimeType: a.mimeType, kind: a.kind, byteSize: a.bytes.length, sha256: a.sha256, storageKey: a.storageKey, scanStatus: 'CLEAN', scanEngine: a.scanEngine })));
          return inq;
        });
      } catch (e) {
        await Promise.allSettled(stored.map((k) => storage.remove(k)));
        throw e;
      }
      await ev(r.id, 'SUBMITTED', { source: input.source, attachments: rows.length });
      await audit({ action: 'inquiry.submit', entityType: 'inquiry', entityId: r.id, metadata: rows.length ? { attachments: rows.length } : {} });
      return { accepted: true, id: r.id };
    },

    async list({ status = '', q = '', projectId = '', followUp = '' } = {}) {
      const conds = [];
      if (status) conds.push(eq(contactMessages.status, status));
      if (projectId) conds.push(eq(contactMessages.projectId, projectId));
      if (followUp === 'due') conds.push(and(isNotNull(contactMessages.followUpAt), lte(contactMessages.followUpAt, new Date()), ne(contactMessages.status, 'CLOSED')));
      if (q) { const like = `%${String(q).replace(/[%_\\]/g, '\\$&')}%`; conds.push(or(ilike(contactMessages.name, like), ilike(contactMessages.email, like), ilike(contactMessages.message, like), ilike(contactMessages.requirements, like), ilike(contactMessages.projectName, like))); }
      return (await db.select({ ...getTableColumns(contactMessages), attachmentCount: sql`(select count(*)::int from inquiry_attachments a where a.inquiry_id = contact_messages.id)`.mapWith(Number) }).from(contactMessages).where(conds.length ? and(...conds) : undefined).orderBy(desc(contactMessages.createdAt)).limit(200)).map(view);
    },

    async get(id) {
      const r = await row(id);
      const starred = r.starredProjectIds.length ? await db.select({ id: projects.id, name: projects.name, slug: projects.slug, publicationStatus: projects.publicationStatus }).from(projects).where(inArray(projects.id, r.starredProjectIds)) : [];
      const notes = await db.select().from(inquiryNotes).where(eq(inquiryNotes.inquiryId, id)).orderBy(desc(inquiryNotes.createdAt));
      const events = await db.select().from(inquiryEvents).where(eq(inquiryEvents.inquiryId, id)).orderBy(desc(inquiryEvents.createdAt), desc(inquiryEvents.id));
      const attachments = await db.select().from(inquiryAttachments).where(eq(inquiryAttachments.inquiryId, id)).orderBy(inquiryAttachments.createdAt);
      return { ...view(r), starredProjects: starred, attachments: attachments.map((a) => ({ id: a.id, name: a.originalName, mimeType: a.mimeType, kind: a.kind, byteSize: a.byteSize, scanStatus: a.scanStatus, scanEngine: a.scanEngine })), notes: notes.map((n) => ({ id: n.id, body: n.body, createdAt: n.createdAt.toISOString() })),
        events: events.map((e) => ({ id: e.id, type: e.type, metadata: e.metadata, createdAt: e.createdAt.toISOString() })) };
    },

    /** Owner-only. The caller is an authenticated admin route; the attachment must belong to this inquiry and be clean. */
    async attachment(id, attId, actor) {
      const [a] = await db.select().from(inquiryAttachments).where(and(eq(inquiryAttachments.id, attId), eq(inquiryAttachments.inquiryId, id)));
      if (!a || a.scanStatus !== 'CLEAN' || !storage) throw notFound('attachment');
      const bytes = await storage.get(a.storageKey);
      await audit({ actorUserId: actor, action: 'inquiry.attachment_download', entityType: 'inquiry', entityId: id, metadata: { attachmentId: a.id } });
      return { meta: a, bytes };
    },

    async update(id, { status, followUpAt }, actor) {
      const cur = await row(id); const set = { updatedAt: new Date() };
      if (status !== undefined) {
        if (!INQUIRY_STATUS.includes(status)) throw new AppError(422, 'VALIDATION_FAILED', 'Invalid status', [{ path: 'status', message: INQUIRY_STATUS.join(' | ') }]);
        set.status = status;
      }
      if (followUpAt !== undefined) {
        if (followUpAt !== null && Number.isNaN(Date.parse(followUpAt))) throw new AppError(422, 'VALIDATION_FAILED', 'Invalid date', [{ path: 'followUpAt', message: 'must be an ISO date or null' }]);
        set.followUpAt = followUpAt ? new Date(followUpAt) : null;
      }
      await db.update(contactMessages).set(set).where(eq(contactMessages.id, id));
      if (status !== undefined && status !== cur.status) await ev(id, 'STATUS', { from: cur.status, to: status });
      if (followUpAt !== undefined) await ev(id, 'FOLLOW_UP', { at: set.followUpAt?.toISOString() ?? null });
      await audit({ actorUserId: actor, action: 'inquiry.update', entityType: 'inquiry', entityId: id, metadata: { status, followUp: followUpAt !== undefined } });
      return view(await row(id));
    },

    async addNote(id, body, actor) {
      const text = String(body ?? '').trim();
      if (!text || text.length > 5000) throw new AppError(422, 'VALIDATION_FAILED', 'Note must be 1 to 5000 characters', [{ path: 'body', message: 'invalid length' }]);
      await row(id);
      const [n] = await db.insert(inquiryNotes).values({ inquiryId: id, body: text }).returning();
      await ev(id, 'NOTE', { noteId: n.id });
      await audit({ actorUserId: actor, action: 'inquiry.note', entityType: 'inquiry', entityId: id });
      return { id: n.id, body: n.body, createdAt: n.createdAt.toISOString() };
    },

    async markReplied(id, channel, actor) {
      const cur = await row(id); const now = new Date();
      await db.update(contactMessages).set({ status: cur.status === 'CLOSED' ? 'CLOSED' : 'REPLIED', repliedAt: now, updatedAt: now }).where(eq(contactMessages.id, id));
      await ev(id, 'REPLIED', { channel: String(channel ?? 'email').slice(0, 40) });
      await audit({ actorUserId: actor, action: 'inquiry.replied', entityType: 'inquiry', entityId: id });
      return view(await row(id));
    },

    async convertToProject(id, actor) {
      const cur = await row(id);
      if (cur.convertedProjectId) throw conflict('ALREADY_CONVERTED', 'This inquiry was already converted');
      const slug = `lead-${id.slice(0, 8)}`;
      const project = await db.transaction(async (tx) => {
        const now = new Date();
        const [p] = await tx.insert(projects).values({ slug, name: `Build for ${cur.name}`, summary: '', description: cur.message, publicationStatus: 'DRAFT', lifecycleStatus: 'IN_DEVELOPMENT', createdAt: now, updatedAt: now }).returning();
        await tx.update(contactMessages).set({ convertedProjectId: p.id, updatedAt: now }).where(eq(contactMessages.id, id));
        await tx.insert(inquiryEvents).values({ inquiryId: id, type: 'CONVERTED', metadata: { projectId: p.id } });
        return p;
      });
      await audit({ actorUserId: actor, action: 'inquiry.convert', entityType: 'inquiry', entityId: id, metadata: { projectId: project.id } });
      return { projectId: project.id, slug: project.slug };
    },

    async dueFollowUps() {
      const [{ n }] = await db.select({ n: sql`count(*)::int` }).from(contactMessages).where(and(isNotNull(contactMessages.followUpAt), lte(contactMessages.followUpAt, new Date()), ne(contactMessages.status, 'CLOSED')));
      return n;
    },
    async unreadCount() { const [{ n }] = await db.select({ n: sql`count(*)::int` }).from(contactMessages).where(eq(contactMessages.status, 'NEW')); return n; },
  };
}
