import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { media, mediaVariants, mediaUploads } from '../../database/schema.js';
import { AppError, notFound } from '../../core/errors.js';
import { sha256 } from '../../core/crypto.js';
import { referencedMediaIds } from '../../../../shared/validation/blocks.js';
import { sniffVideo, VideoRejected } from './video.js';
import { sniffImage, sniffAudio, validatePdf, validateGltf, FileRejected } from './validators.js';

export const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_DIM = 8000;

const sniff = sniffImage;

const DEFAULT_LIMITS = { audioBytes: 25 * 1024 * 1024, documentBytes: 20 * 1024 * 1024, modelBytes: 15 * 1024 * 1024 };
const MIN_PART = 5 * 1024 * 1024; const MAX_PARTS = 10_000; const UPLOAD_TTL_MS = 6 * 3_600_000;
const journalImageIds = (body) => [...String(body ?? '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '').matchAll(/!\[[^\]\n]{0,300}\]\(\/media\/([0-9a-f-]{36})\)/gi)].map((m) => m[1].toLowerCase());
export const safeName = (name, fallback) => {
  const base = String(name ?? '').split(/[\\/]/).pop().normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, '').replace(/^\.+/, '').trim().slice(0, 120);
  return base || fallback;
};
const toHex = ({ r, g, b }) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

export function createLocalStorage(dir) {
  const full = (key) => { const p = path.resolve(dir, key); if (!p.startsWith(path.resolve(dir) + path.sep)) throw new Error('path traversal'); return p; };
  return {
    async put(key, buf) { await fs.mkdir(path.dirname(full(key)), { recursive: true }); await fs.writeFile(full(key), buf); },
    async get(key) {
      try { return await fs.readFile(full(key)); }
      catch (e) { if (e?.code === 'ENOENT') throw notFound('media file'); throw e; }
    },
    async remove(key) { await fs.rm(full(key), { force: true }); },
  };
}

export const ORPHAN_GRACE_DAYS = 7;
const NOT_REFERENCED = sql`(
  not exists (select 1 from projects p where p.cover_media_id = m.id or p.og_image_media_id = m.id)
  and not exists (select 1 from project_sections s where s.data::text like '%' || m.id::text || '%')
  and not exists (select 1 from project_releases r where r.media_ids @> to_jsonb(m.id::text))
  and not exists (select 1 from journal_posts j where j.deleted_at is null and j.body like '%' || m.id::text || '%')
  and not exists (select 1 from announcements a where a.thumbnail_media_id = m.id)
  and not exists (select 1 from media v where v.poster_media_id = m.id and v.deleted_at is null)
  and not exists (select 1 from site_settings ss where ss.value::text like '%' || m.id::text || '%')
  and not exists (select 1 from revisions rv where rv.snapshot::text like '%' || m.id::text || '%')
)`;

export const VARIANT_WIDTHS = [480, 960, 1600];
export const VARIANT_FORMATS = ['webp', 'avif', 'jpeg'];

export function createMediaService({ db, storage, audit, jobs = null, video = null, maxVideoBytes = MAX_VIDEO_BYTES, limits: lim = {}, presignSeconds = 300 }) {
  const limits = { ...DEFAULT_LIMITS, ...lim };
  // A poster is as visible as the video that owns it.
  async function withPosterOwners(id) {
    const owners = await db.select({ id: media.id }).from(media).where(and(eq(media.posterMediaId, id), isNull(media.deletedAt), eq(media.isPrivate, false)));
    return [id, ...owners.map((x) => x.id)].map((x) => x.toLowerCase());
  }
  // The text match only narrows the candidates; access comes from the block's validated media fields.
  const referencing = (rows, ref) => rows.filter((x) => referencedMediaIds(x.block_type, x.data).includes(ref));

  async function visibilityOf(id) {
    const all = await Promise.all((await withPosterOwners(id)).map(visibilityOfOne));
    return { pub: all.some((x) => x.pub), restricted: all.some((x) => x.restricted) };
  }
  /** Draft preview: the file must be used by this one project. Deleted, private and unprocessed files never qualify. */
  async function loadForPreview(id, projectId) {
    const [m] = await db.select().from(media).where(and(eq(media.id, id), isNull(media.deletedAt), eq(media.isPrivate, false)));
    if (!m || m.processingStatus !== 'READY') throw notFound('media');
    for (const ref of await withPosterOwners(id)) {
      const direct = await db.execute(sql`select 1 from projects p where p.id = ${projectId} and p.deleted_at is null and (
        p.cover_media_id = ${ref} or p.og_image_media_id = ${ref}
        or exists (select 1 from project_releases r where r.project_id = p.id and r.deleted_at is null and r.visibility <> 'PRIVATE' and r.media_ids @> to_jsonb(${ref}::text))) limit 1`);
      if (direct.rows.length) return m;
      const blocks = await db.execute(sql`select s.block_type, s.data from project_sections s join projects p on p.id = s.project_id
        where p.id = ${projectId} and p.deleted_at is null and s.is_visible and lower(s.data::text) like ${'%' + ref + '%'}`);
      if (referencing(blocks.rows, ref).length) return m;
    }
    throw notFound('media');
  }
  // Archived and deleted projects grant no access: their pages are gone, so their files are too.
  async function visibilityOfOne(ref) {
    const direct = await db.execute(sql`select p.publication_status as s from projects p where p.deleted_at is null and p.lifecycle_status <> 'ARCHIVED' and (
      p.cover_media_id = ${ref} or p.og_image_media_id = ${ref}
      or exists (select 1 from project_releases r where r.project_id = p.id and r.deleted_at is null and r.visibility <> 'PRIVATE' and r.media_ids @> to_jsonb(${ref}::text)))`);
    const blocks = await db.execute(sql`select p.publication_status as s, x.block_type, x.data from project_sections x join projects p on p.id = x.project_id
      where p.deleted_at is null and p.lifecycle_status <> 'ARCHIVED' and x.is_visible and lower(x.data::text) like ${'%' + ref + '%'}`);
    const states = new Set([...direct.rows, ...referencing(blocks.rows, ref)].map((x) => x.s));
    const a = await db.execute(sql`select 1 from announcements a left join projects p on p.id = a.project_id where a.thumbnail_media_id = ${ref} and a.is_active and a.deleted_at is null and (p.id is null or (p.publication_status = 'PUBLISHED' and p.lifecycle_status <> 'ARCHIVED')) limit 1`);
    const journal = await db.execute(sql`select publication_status as s, body from journal_posts where deleted_at is null and body like ${'%' + '/media/' + ref + '%'}`);
    const journalStates = journal.rows.filter((x) => journalImageIds(x.body).includes(ref.toLowerCase())).map((x) => x.s);
    const siteImage = await db.execute(sql`select 1 from site_settings where (key = 'site.seo' and (value->>'defaultOgImageMediaId' = ${ref} or value->>'faviconMediaId' = ${ref})) or (key = 'site.home' and value->>'heroImageMediaId' = ${ref}) limit 1`);
    return { pub: states.has('PUBLISHED') || states.has('UNLISTED') || journalStates.some((s) => s === 'PUBLISHED' || s === 'UNLISTED') || a.rows.length > 0 || siteImage.rows.length > 0,
      restricted: states.has('RESTRICTED') || journalStates.includes('RESTRICTED') };
  }
  async function load(id, scope) {
    const [m] = await db.select().from(media).where(and(eq(media.id, id), isNull(media.deletedAt), eq(media.isPrivate, false)));
    if (!m || m.processingStatus !== 'READY') throw notFound('media');
    const v = await visibilityOf(id);
    if (!(scope === 'public' ? v.pub : v.restricted && !v.pub)) throw notFound('media');
    return m;
  }
  async function storeValidated(buf, { kind, ext, mimeType, altText, name, fallbackName, meta }, actor) {
    const digest = sha256(buf);
    const key = `public/${kind.toLowerCase()}-${digest}.${ext}`;
    const [existing] = await db.select().from(media).where(and(eq(media.storageKey, key), isNull(media.deletedAt)));
    if (existing) {
      const [kept] = await db.update(media).set({ orphanedAt: null }).where(and(eq(media.id, existing.id), isNull(media.deletedAt))).returning();
      if (kept) return view(kept);
    }
    await storage.put(key, buf);
    const [m] = await db.insert(media).values({ storageKey: key, mimeType, byteSize: buf.length, altText: String(altText).slice(0, 300), sha256: digest, kind, originalName: safeName(name, fallbackName), meta }).returning();
    await audit({ actorUserId: actor, action: `media.${kind.toLowerCase()}_upload`, entityType: 'media', entityId: m.id });
    return view(m);
  }
  const svc = {
    metaPreview: loadForPreview,
    async metaSitePreview(id) {
      const [m] = await db.select().from(media).where(and(eq(media.id, id), isNull(media.deletedAt), eq(media.isPrivate, false), eq(media.kind, 'IMAGE'), eq(media.processingStatus, 'READY')));
      if (!m) throw notFound('media');
      return m;
    },
    /** `format: 'jpeg'` asks for the JPEG rendition explicitly; otherwise AVIF (if accepted) then WebP. */
    async variantFor(m, { width, acceptAvif, format = null }) {
      if (!width || !VARIANT_WIDTHS.includes(width) || width >= (m.width ?? 0)) return null;
      const rows = await db.select().from(mediaVariants).where(and(eq(mediaVariants.mediaId, m.id), eq(mediaVariants.width, width)));
      const pick = format === 'jpeg' ? rows.find((r) => r.format === 'jpeg') : (acceptAvif && rows.find((r) => r.format === 'avif')) || rows.find((r) => r.format === 'webp');
      if (!pick) return null;
      return { bytes: await storage.get(pick.storageKey), mimeType: `image/${pick.format}`, format: pick.format };
    },
    async generateVariants(mediaId) {
      const [m] = await db.select().from(media).where(and(eq(media.id, mediaId), isNull(media.deletedAt)));
      if (!m || m.kind === 'DOCUMENT' || m.kind === 'MODEL' || m.kind === 'AUDIO' || m.kind === 'VIDEO') return 0;
      const have = new Set((await db.select().from(mediaVariants).where(eq(mediaVariants.mediaId, mediaId))).map((v) => `${v.width}.${v.format}`));
      const src = await storage.get(m.storageKey); let made = 0;
      for (const width of VARIANT_WIDTHS) {
        if (width >= (m.width ?? 0)) continue;
        for (const format of VARIANT_FORMATS) {
          if (have.has(`${width}.${format}`)) continue;
          const img = sharp(src).resize({ width, withoutEnlargement: true });
          const buf = format === 'avif' ? await img.avif({ quality: 50, effort: 2 }).toBuffer()
            : format === 'jpeg' ? await img.flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
              : await img.webp({ quality: 80 }).toBuffer();
          const key = `variants/${m.sha256}-${width}.${format === 'jpeg' ? 'jpg' : format}`;
          await storage.put(key, buf);
          await db.insert(mediaVariants).values({ mediaId, width, format, storageKey: key, byteSize: buf.length }).onConflictDoNothing();
          made++;
        }
      }
      return made;
    },
    async variantsOf(mediaId) { return (await db.select().from(mediaVariants).where(eq(mediaVariants.mediaId, mediaId))).map((v) => ({ width: v.width, format: v.format, byteSize: v.byteSize })); },
    async status(id) {
      const [m] = await db.select().from(media).where(and(eq(media.id, id), isNull(media.deletedAt)));
      if (!m) throw notFound('media');
      return view(m);
    },
    async list() { return (await db.select().from(media).where(isNull(media.deletedAt)).orderBy(sql`${media.createdAt} desc`).limit(200)).map((m) => ({ ...view(m), isPrivate: m.isPrivate, createdAt: m.createdAt.toISOString() })); },
    async unreferenced() {
      const r = await db.execute(sql`select m.id from media m where m.deleted_at is null and ${NOT_REFERENCED}`);
      return r.rows.map((x) => x.id);
    },
    async sweepOrphans({ graceDays = ORPHAN_GRACE_DAYS, batch = 100, now = new Date() } = {}) {
      const cutoff = new Date(now.getTime() - graceDays * 86_400_000);
      const marked = (await db.execute(sql`update media m set orphaned_at = ${now} where m.orphaned_at is null and m.deleted_at is null and ${NOT_REFERENCED} returning m.id`)).rows.length;
      const cleared = (await db.execute(sql`update media m set orphaned_at = null where m.orphaned_at is not null and not (${NOT_REFERENCED}) returning m.id`)).rows.length;
      const due = (await db.execute(sql`select m.id from media m where m.orphaned_at <= ${cutoff} and m.created_at <= ${cutoff} order by m.orphaned_at limit ${batch}`)).rows;
      let purged = 0; let failed = 0;
      for (const { id } of due) {
        try {
          const done = await db.transaction(async (tx) => {
            const locked = (await tx.execute(sql`select m.id, m.storage_key from media m where m.id = ${id} and m.orphaned_at <= ${cutoff} and ${NOT_REFERENCED} for update`)).rows[0];
            if (!locked) return false;
            const variants = await tx.select({ key: mediaVariants.storageKey }).from(mediaVariants).where(eq(mediaVariants.mediaId, id));
            for (const key of [...variants.map((v) => v.key), locked.storage_key]) await storage.remove(key);
            await tx.delete(media).where(eq(media.id, id));
            return true;
          });
          if (done) { purged++; await audit({ actorUserId: null, action: 'media.purged', entityType: 'media', entityId: id }); }
        } catch { failed++; }
      }
      return { marked, cleared, purged, failed, pending: due.length - purged - failed };
    },
    async upload(buf, { altText = '' }, actor) {
      if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', `Upload must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes`);
      if (!sniff(buf)) throw new AppError(415, 'UNSUPPORTED_MEDIA', 'Only PNG, JPEG and WebP images are accepted (checked by file signature)');
      let out;
      try {
        const img = sharp(buf, { limitInputPixels: MAX_DIM * MAX_DIM, failOn: 'error' });
        const meta = await img.metadata();
        if (!meta.width || !meta.height || meta.width > MAX_DIM || meta.height > MAX_DIM) throw new Error('dimensions');
        out = await img.rotate().resize({ width: 2400, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
      } catch { throw new AppError(422, 'INVALID_IMAGE', 'Image could not be decoded or exceeds size limits'); }
      const digest = sha256(out.data);
      const key = `public/${digest}.webp`;
      const dominantColor = await sharp(out.data).stats().then((st) => toHex(st.dominant), () => null);
      const [existing] = await db.select().from(media).where(and(eq(media.storageKey, key), isNull(media.deletedAt)));
      if (existing) {
        const [kept] = await db.update(media).set({ orphanedAt: null }).where(and(eq(media.id, existing.id), isNull(media.deletedAt))).returning();
        if (kept) return view(kept);
      }
      await storage.put(key, out.data);
      const [m] = await db.insert(media).values({ storageKey: key, mimeType: 'image/webp', byteSize: out.data.length, width: out.info.width, height: out.info.height, altText: altText.slice(0, 300), sha256: digest, dominantColor }).returning();
      await audit({ actorUserId: actor, action: 'media.upload', entityType: 'media', entityId: m.id });
      await jobs?.enqueue('media.variants', { mediaId: m.id }, { idempotencyKey: `media.variants:${m.id}` });
      return view(m);
    },

    async uploadVideo(buf, { altText = '' }, actor) {
      if (!video || !(await video.available())) throw new AppError(501, 'VIDEO_UNAVAILABLE', 'Video processing is not available on this server (ffmpeg is not installed)');
      if (buf.length === 0 || buf.length > maxVideoBytes) throw new AppError(413, 'FILE_TOO_LARGE', `Video must be between 1 byte and ${maxVideoBytes} bytes`);
      if (!sniffVideo(buf)) throw new AppError(415, 'UNSUPPORTED_MEDIA', 'Only MP4, MOV and WebM videos are accepted (checked by file signature)');
      const digest = sha256(buf);
      const [existing] = await db.select().from(media).where(and(eq(media.sha256, digest), eq(media.kind, 'VIDEO'), isNull(media.deletedAt)));
      if (existing && existing.processingStatus !== 'FAILED') {
        await db.update(media).set({ orphanedAt: null }).where(eq(media.id, existing.id));
        return view(existing);
      }
      if (existing) await db.delete(media).where(eq(media.id, existing.id));
      const key = `video-src/${digest}`;
      await storage.put(key, buf);
      const [m] = await db.insert(media).values({ storageKey: key, mimeType: 'video/mp4', byteSize: buf.length, altText: altText.slice(0, 300), sha256: digest, kind: 'VIDEO', processingStatus: 'PROCESSING' }).returning();
      await audit({ actorUserId: actor, action: 'media.video_upload', entityType: 'media', entityId: m.id });
      await jobs?.enqueue('media.video', { mediaId: m.id }, { idempotencyKey: `media.video:${m.id}` });
      return view(m);
    },
    async processVideo(mediaId, job = null) {
      const [m] = await db.select().from(media).where(and(eq(media.id, mediaId), eq(media.kind, 'VIDEO'), isNull(media.deletedAt)));
      if (!m || m.processingStatus !== 'PROCESSING') return 'skipped';
      const fail = async (reason) => { await db.update(media).set({ processingStatus: 'FAILED', failureReason: reason.slice(0, 300) }).where(eq(media.id, m.id)); return 'failed'; };
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hamxell-video-'));
      try {
        const input = path.join(dir, 'in.bin'); const output = path.join(dir, 'out.mp4'); const posterFile = path.join(dir, 'poster.png');
        await fs.writeFile(input, await storage.get(m.storageKey));
        const info = await video.probe(input);
        await video.transcode(input, output);
        const done = await video.probe(output);
        await video.poster(output, posterFile, done.durationMs / 2);
        const bytes = await fs.readFile(output);
        let poster = null;
        try { poster = await svc.upload(await fs.readFile(posterFile), { altText: 'Video poster' }, null); } catch { poster = null; }
        const finalKey = `public/video-${m.sha256}.mp4`;
        await storage.put(finalKey, bytes);
        await db.update(media).set({ storageKey: finalKey, mimeType: 'video/mp4', byteSize: bytes.length, width: done.width, height: done.height, durationMs: done.durationMs ?? info.durationMs, posterMediaId: poster?.id ?? null, processingStatus: 'READY', failureReason: null }).where(eq(media.id, m.id));
        if (m.storageKey !== finalKey) await storage.remove(m.storageKey).catch(() => {});
        await audit({ actorUserId: null, action: 'media.video_ready', entityType: 'media', entityId: m.id });
        return 'ready';
      } catch (e) {
        if (e instanceof VideoRejected) return fail(e.message);
        if (job && job.attempts >= job.maxAttempts) { await fail('Video processing failed'); }
        throw e;
      } finally { await fs.rm(dir, { recursive: true, force: true }); }
    },

    // ---- audio ---------------------------------------------------------------------------------------------
    async uploadAudio(buf, { altText = '', name = '' }, actor) {
      if (!video || !video.probeAudio || !(await video.available())) throw new AppError(501, 'AUDIO_UNAVAILABLE', 'Audio processing is not available on this server (ffmpeg is not installed)');
      if (buf.length === 0 || buf.length > limits.audioBytes) throw new AppError(413, 'FILE_TOO_LARGE', `Audio must be between 1 byte and ${limits.audioBytes} bytes`);
      if (!sniffAudio(buf)) throw new AppError(415, 'UNSUPPORTED_MEDIA', 'Only MP3, M4A, OGG, FLAC, WAV and WebM audio is accepted (checked by file signature)');
      const digest = sha256(buf);
      const [existing] = await db.select().from(media).where(and(eq(media.sha256, digest), eq(media.kind, 'AUDIO'), isNull(media.deletedAt)));
      if (existing && existing.processingStatus !== 'FAILED') { await db.update(media).set({ orphanedAt: null }).where(eq(media.id, existing.id)); return view(existing); }
      if (existing) await db.delete(media).where(eq(media.id, existing.id));
      const key = `audio-src/${digest}`;
      await storage.put(key, buf);
      const [m] = await db.insert(media).values({ storageKey: key, mimeType: 'audio/mp4', byteSize: buf.length, altText: altText.slice(0, 300), sha256: digest, kind: 'AUDIO', processingStatus: 'PROCESSING', originalName: safeName(name, '') || null }).returning();
      await audit({ actorUserId: actor, action: 'media.audio_upload', entityType: 'media', entityId: m.id });
      await jobs?.enqueue('media.audio', { mediaId: m.id }, { idempotencyKey: `media.audio:${m.id}` });
      return view(m);
    },
    async processAudio(mediaId, job = null) {
      const [m] = await db.select().from(media).where(and(eq(media.id, mediaId), eq(media.kind, 'AUDIO'), isNull(media.deletedAt)));
      if (!m || m.processingStatus !== 'PROCESSING') return 'skipped';
      const fail = async (reason) => { await db.update(media).set({ processingStatus: 'FAILED', failureReason: reason.slice(0, 300) }).where(eq(media.id, m.id)); return 'failed'; };
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hamxell-audio-'));
      try {
        const input = path.join(dir, 'in.bin'); const output = path.join(dir, 'out.m4a');
        await fs.writeFile(input, await storage.get(m.storageKey));
        await video.probeAudio(input);
        await video.transcodeAudio(input, output);
        const done = await video.probeAudio(output);
        const bytes = await fs.readFile(output);
        const finalKey = `public/audio-${m.sha256}.m4a`;
        await storage.put(finalKey, bytes);
        await db.update(media).set({ storageKey: finalKey, mimeType: 'audio/mp4', byteSize: bytes.length, durationMs: done.durationMs, processingStatus: 'READY', failureReason: null }).where(eq(media.id, m.id));
        if (m.storageKey !== finalKey) await storage.remove(m.storageKey).catch(() => {});
        await audit({ actorUserId: null, action: 'media.audio_ready', entityType: 'media', entityId: m.id });
        return 'ready';
      } catch (e) {
        if (e instanceof VideoRejected) return fail(e.message);
        if (job && job.attempts >= job.maxAttempts) { await fail('Audio processing failed'); }
        throw e;
      } finally { await fs.rm(dir, { recursive: true, force: true }); }
    },

    // ---- documents (PDF) and 3D models (glTF/GLB) -----------------------------------------------------------
    async uploadDocument(buf, { altText = '', name = '' }, actor) {
      if (buf.length === 0 || buf.length > limits.documentBytes) throw new AppError(413, 'FILE_TOO_LARGE', `Document must be between 1 byte and ${limits.documentBytes} bytes`);
      let info;
      try { info = validatePdf(buf); } catch (e) { if (e instanceof FileRejected) throw new AppError(415, 'UNSUPPORTED_MEDIA', e.message); throw e; }
      return storeValidated(buf, { kind: 'DOCUMENT', ext: 'pdf', mimeType: 'application/pdf', altText, name, fallbackName: 'document.pdf', meta: { pages: info.pages } }, actor);
    },
    async uploadModel(buf, { altText = '', name = '' }, actor) {
      if (buf.length === 0 || buf.length > limits.modelBytes) throw new AppError(413, 'FILE_TOO_LARGE', `3D model must be between 1 byte and ${limits.modelBytes} bytes`);
      let info;
      try { info = validateGltf(buf, { maxBytes: limits.modelBytes }); } catch (e) { if (e instanceof FileRejected) throw new AppError(415, 'UNSUPPORTED_MEDIA', e.message); throw e; }
      return storeValidated(buf, { kind: 'MODEL', ext: info.format, mimeType: info.mimeType, altText, name, fallbackName: `model.${info.format}`, meta: { format: info.format, ...info.stats } }, actor);
    },

    // ---- direct (browser to object storage) multipart upload ------------------------------------------------
    directUploadAvailable() { return typeof storage.createMultipartUpload === 'function' && typeof storage.presignUploadPart === 'function'; },
    kindLimit(kind) { return { VIDEO: maxVideoBytes, AUDIO: limits.audioBytes, DOCUMENT: limits.documentBytes, MODEL: limits.modelBytes }[kind] ?? null; },
    async startDirectUpload({ kind, filename, size, altText = '', partSizeBytes = 8 * 1024 * 1024 }, actor, now = new Date()) {
      if (!svc.directUploadAvailable()) throw new AppError(501, 'DIRECT_UPLOAD_UNAVAILABLE', 'Direct uploads need STORAGE_DRIVER=s3');
      const cap = svc.kindLimit(kind);
      if (!cap) throw new AppError(422, 'VALIDATION_FAILED', 'Unsupported kind', [{ path: 'kind', message: 'VIDEO | AUDIO | DOCUMENT | MODEL' }]);
      if (!Number.isInteger(size) || size < 1 || size > cap) throw new AppError(413, 'FILE_TOO_LARGE', `A ${kind.toLowerCase()} must be between 1 byte and ${cap} bytes`);
      let partSize = Math.max(MIN_PART, partSizeBytes);
      if (Math.ceil(size / partSize) > MAX_PARTS) partSize = Math.ceil(size / MAX_PARTS);
      const partCount = Math.ceil(size / partSize);
      const key = `staging/${crypto.randomUUID()}`;
      const uploadId = await storage.createMultipartUpload(key);
      const expiresAt = new Date(now.getTime() + UPLOAD_TTL_MS);
      const [u] = await db.insert(mediaUploads).values({ kind, filename: safeName(filename, 'upload'), declaredBytes: size, storageKey: key, uploadId, partSize, partCount, altText: altText.slice(0, 300), createdBy: actor, expiresAt }).returning();
      const parts = Array.from({ length: partCount }, (_x, i) => ({ partNumber: i + 1, url: storage.presignUploadPart(key, uploadId, i + 1, { expiresSeconds: 3600, now }) }));
      await audit({ actorUserId: actor, action: 'media.direct_upload_start', entityType: 'media_upload', entityId: u.id, metadata: { kind, size } });
      return { id: u.id, partSize, partCount, expiresAt: expiresAt.toISOString(), parts };
    },
    async completeDirectUpload(id, parts, actor, now = new Date()) {
      const [u] = await db.select().from(mediaUploads).where(eq(mediaUploads.id, id));
      if (!u) throw notFound('upload');
      if (u.status !== 'OPEN') throw new AppError(409, 'UPLOAD_CLOSED', `This upload is already ${u.status.toLowerCase()}`);
      if (u.expiresAt <= now) { await svc.abortDirectUpload(id, actor); throw new AppError(410, 'UPLOAD_EXPIRED', 'This upload expired; start a new one'); }
      const nums = parts.map((p) => p.partNumber).sort((a, b) => a - b);
      if (parts.length !== u.partCount || nums.some((n, i) => n !== i + 1)) throw new AppError(422, 'VALIDATION_FAILED', `Expected parts 1 to ${u.partCount}`, [{ path: 'parts', message: 'every part number from 1 to the part count must be listed once' }]);
      const close = async (status, extra = {}) => { await db.update(mediaUploads).set({ status, ...extra }).where(eq(mediaUploads.id, id)); };
      try {
        await storage.completeMultipartUpload(u.storageKey, u.uploadId, parts);
      } catch (e) { await storage.abortMultipartUpload(u.storageKey, u.uploadId).catch(() => {}); await close('FAILED'); throw e; }
      let result;
      try {
        const stat = await storage.head(u.storageKey);
        if (!stat) throw new AppError(422, 'UPLOAD_INCOMPLETE', 'The uploaded object is missing');
        if (stat.size !== u.declaredBytes) throw new AppError(422, 'UPLOAD_SIZE_MISMATCH', 'The uploaded size does not match what was declared');
        const bytes = await storage.get(u.storageKey);
        const args = [bytes, { altText: u.altText, name: u.filename }, actor];
        result = u.kind === 'VIDEO' ? await svc.uploadVideo(...args) : u.kind === 'AUDIO' ? await svc.uploadAudio(...args) : u.kind === 'DOCUMENT' ? await svc.uploadDocument(...args) : await svc.uploadModel(...args);
      } catch (e) { await close('FAILED'); throw e; }
      finally { await storage.remove(u.storageKey).catch(() => {}); }
      await close('COMPLETED', { mediaId: result.id });
      await audit({ actorUserId: actor, action: 'media.direct_upload_complete', entityType: 'media_upload', entityId: id, metadata: { mediaId: result.id } });
      return result;
    },
    async abortDirectUpload(id, actor) {
      const [u] = await db.select().from(mediaUploads).where(eq(mediaUploads.id, id));
      if (!u) throw notFound('upload');
      if (u.status !== 'OPEN') return { status: u.status };
      await storage.abortMultipartUpload(u.storageKey, u.uploadId).catch(() => {});
      await db.update(mediaUploads).set({ status: 'ABORTED' }).where(eq(mediaUploads.id, id));
      await audit({ actorUserId: actor, action: 'media.direct_upload_abort', entityType: 'media_upload', entityId: id });
      return { status: 'ABORTED' };
    },
    /** Aborts stale multipart uploads so their parts stop costing storage. */
    async expireUploads({ now = new Date() } = {}) {
      const stale = await db.select().from(mediaUploads).where(and(eq(mediaUploads.status, 'OPEN'), sql`${mediaUploads.expiresAt} <= ${now}`)).limit(100);
      let expired = 0;
      for (const u of stale) {
        try { await storage.abortMultipartUpload(u.storageKey, u.uploadId); await db.update(mediaUploads).set({ status: 'EXPIRED' }).where(eq(mediaUploads.id, u.id)); expired++; } catch { }
      }
      return { expired };
    },

    // ---- presigned access ------------------------------------------------------------------------------------
    /** A short-lived storage URL for the stored object, or null when the driver cannot presign (local disk). */
    /** @param {any} m @param {{ seconds?: number, filename?: string }} [o] */
    presignedUrl(m, { seconds = presignSeconds, filename } = {}) {
      if (typeof storage.presignGet !== 'function') return null;
      return storage.presignGet(m.storageKey, { expiresSeconds: seconds, filename, contentType: m.mimeType });
    },
    async getPublic(id) { const m = await load(id, 'public'); return { meta: m, bytes: await storage.get(m.storageKey) }; },
    async getRestricted(id) { const m = await load(id, 'restricted'); return { meta: m, bytes: await storage.get(m.storageKey) }; },
    async readOriginal(m) { return storage.get(m.storageKey); },
    async setCaption(id, track, actor) {
      const { meta } = await svc.getAdmin(id);
      if (meta.kind !== 'VIDEO') throw new AppError(422, 'VALIDATION_FAILED', 'Captions can only be added to a video');
      const rest = meta.captions.filter((t) => t.lang !== track.lang);
      if (rest.length >= 10) throw new AppError(422, 'VALIDATION_FAILED', 'At most 10 caption tracks');
      await db.update(media).set({ captions: [...rest, track] }).where(eq(media.id, id));
      await audit({ actorUserId: actor, action: 'media.caption.save', entityType: 'media', entityId: id, metadata: { lang: track.lang } });
    },
    async removeCaption(id, lang, actor) {
      const { meta } = await svc.getAdmin(id);
      await db.update(media).set({ captions: meta.captions.filter((t) => t.lang !== lang) }).where(eq(media.id, id));
      await audit({ actorUserId: actor, action: 'media.caption.delete', entityType: 'media', entityId: id, metadata: { lang } });
    },
    async metaPublic(id) { return load(id, 'public'); },
    async metaRestricted(id) { return load(id, 'restricted'); },
    async getAdmin(id) {
      const [m] = await db.select().from(media).where(and(eq(media.id, id), isNull(media.deletedAt)));
      if (!m) throw notFound('media');
      return { meta: m, bytes: await storage.get(m.storageKey) };
    },
  };
  return svc;
}
const view = (m) => ({ id: m.id, width: m.width, height: m.height, byteSize: m.byteSize, altText: m.altText, mimeType: m.mimeType, kind: m.kind, processingStatus: m.processingStatus, durationMs: m.durationMs, posterMediaId: m.posterMediaId, failureReason: m.failureReason, dominantColor: m.dominantColor ?? null, originalName: m.originalName ?? null, meta: m.meta ?? {} });
