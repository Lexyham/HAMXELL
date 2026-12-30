import { router } from '../../core/router.js';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { parse, AppError, readJson, uuidParam } from '../../core/errors.js';
import { rateLimit } from '../../middleware/security.js';
import { vaultNoteListQuerySchema, expiringQuerySchema } from '../../../../shared/validation/admin.js';
import { pinSchema, noteCreateSchema, noteUpdateSchema, secretCreateSchema, secretUpdateSchema } from '../../../../shared/validation/vault.js';
import { extractDocumentText, inspectZipBuffer, extractZipTextEntry, extractZipEntryBuffer } from '../../core/document-extract.js';
import { ArchiveError } from '../../core/archive.js';

const passphrase = z.string().min(12).max(256);
const versionParamSchema = z.coerce.number().int().min(1).max(1_000_000);
const schemas = {
  setup: z.object({ password: z.string().min(1).max(256), pin: pinSchema }).strict(),
  reset: z.object({ password: z.string().min(1).max(256), totp: z.string().max(20).optional(), newPin: pinSchema }).strict(),
  pin: z.object({ pin: z.string().max(12) }).strict(),
  restoreSecret: z.object({ pin: z.string().max(12), versionId: z.string().uuid() }).strict(),
  backup: z.object({ pin: z.string().max(12), passphrase }).strict(),
  verify: z.object({ archive: z.string().max(12_000_000), passphrase: z.string().max(256) }).strict(),
  promote: z.object({ mediaIds: z.array(z.string().uuid()).max(50).default([]) }).strict(),
  environment: z.object({ projectId: z.string().uuid().nullable().default(null), values: z.record(z.string().min(1).max(120), z.string().max(20000)).refine((v) => Object.keys(v).length <= 100) }).strict(),
  environmentReveal: z.object({ projectId: z.string().uuid().nullable().default(null), environment: z.enum(['DEV', 'TEST', 'PROD']), pin: z.string().max(12) }).strict(),
  archiveEntry: z.object({ pin: z.string().max(12), path: z.string().min(1).max(255) }).strict(),
  restore: z.object({ pin: z.string().max(12), archive: z.string().max(12_000_000), passphrase: z.string().max(256) }).strict(),
};

export function vaultRoutes({ vault, audit, journal }) {
  const r = router();
  const uid = (c) => c.get('auth').user.id; const sid = (c) => c.get('auth').session.id;
  const pinLimit = rateLimit({ name: 'vault-pin', limit: 30, windowMs: 15 * 60_000 });
  const log = (c, action, meta) => audit({ actorUserId: uid(c), action, metadata: meta ?? {} });

  r.get('/status', async (c) => c.json({ data: await vault.status(uid(c), c.get('auth').session) }));
  r.post('/pin/setup', pinLimit, async (c) => { await vault.setupPin(uid(c), parse(schemas.setup, await readJson(c))); await log(c, 'vault.pin.set'); return c.json({ data: { ok: true } }, 201); });
  r.post('/pin/reset', rateLimit({ name: 'reauth', limit: 5, windowMs: 15 * 60_000 }), async (c) => { await vault.resetPin(uid(c), parse(schemas.reset, await readJson(c))); await log(c, 'vault.pin.reset'); return c.json({ data: { ok: true } }); });
  r.post('/unlock', pinLimit, async (c) => { await vault.unlock(uid(c), sid(c), parse(schemas.pin, await readJson(c)).pin); await log(c, 'vault.unlock'); return c.json({ data: { unlocked: true } }); });
  r.post('/lock', async (c) => { await vault.lock(sid(c)); return c.json({ data: { unlocked: false } }); });

  const g = router();
  g.use('*', async (c, next) => {
    if (!vault.isUnlocked(c.get('auth').session)) { await vault.lock(sid(c)); throw new AppError(423, 'VAULT_LOCKED', 'The Vault is locked'); }
    await vault.touch(sid(c)); await next();
  });
  g.get('/environments', async (c) => { const q = c.req.query(); const projectId = q.projectId ? z.string().uuid().parse(q.projectId) : null; return c.json({ data: await vault.listEnvironments(uid(c), projectId) }); });
  g.put('/environments/:environment', async (c) => { const environment = c.req.param('environment').toUpperCase(); if (!['DEV', 'TEST', 'PROD'].includes(environment)) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown environment'); const b = parse(schemas.environment, await readJson(c)); return c.json({ data: await vault.saveEnvironment(uid(c), b.projectId, environment, b.values) }); });
  g.post('/environments/reveal', pinLimit, async (c) => { const b = parse(schemas.environmentReveal, await readJson(c)); return c.json({ data: await vault.revealEnvironment(uid(c), b.projectId, b.environment, b.pin) }); });
  g.delete('/environments/:environment', async (c) => { const environment = c.req.param('environment').toUpperCase(); if (!['DEV', 'TEST', 'PROD'].includes(environment)) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown environment'); const rawProjectId = c.req.query('projectId'); const projectId = rawProjectId ? z.string().uuid().parse(rawProjectId) : null; await vault.deleteEnvironment(uid(c), projectId, environment); return c.body(null, 204); });
  g.get('/notes', async (c) => c.json({ data: await vault.listNotes(parse(vaultNoteListQuerySchema, c.req.query())) }));
  g.post('/notes', async (c) => { const n = await vault.createNote(parse(noteCreateSchema, await readJson(c))); await log(c, 'vault.note.create', { noteId: n.id }); return c.json({ data: n }, 201); });
  g.get('/notes/:id', async (c) => c.json({ data: await vault.getNote(uuidParam(c)) }));
  g.patch('/notes/:id', async (c) => { const n = await vault.updateNote(uuidParam(c), parse(noteUpdateSchema, await readJson(c))); await log(c, 'vault.note.update', { noteId: n.id }); return c.json({ data: n }); });
  g.delete('/notes/:id', async (c) => { await vault.deleteNote(uuidParam(c)); await log(c, 'vault.note.delete', { noteId: uuidParam(c) }); return c.body(null, 204); });
  g.get('/notes/:id/promotion-images', async (c) => c.json({ data: await journal.promotionImageCandidates(uuidParam(c)) }));
  g.post('/notes/:id/promote-to-journal', async (c) => { const b = parse(schemas.promote, await readJson(c)); const out = await journal.promoteNote(uuidParam(c), uid(c), b.mediaIds); await log(c, 'vault.note.promote', { noteId: uuidParam(c), promotedImages: out.promotedImages, excludedImages: out.excludedImages, strippedLines: out.strippedLines }); return c.json({ data: out }, 201); });
  g.get('/notes/:id/versions', async (c) => c.json({ data: await vault.listVersions(uuidParam(c)) }));
  g.post('/notes/:id/versions/:v/restore', async (c) => c.json({ data: await vault.restoreVersion(uuidParam(c), parse(versionParamSchema, c.req.param('v'))) }));
  g.post('/notes/:id/secrets', async (c) => { const s = await vault.addSecret(uuidParam(c), parse(secretCreateSchema, await readJson(c))); await log(c, 'vault.secret.add', { secretId: s.id }); return c.json({ data: s }, 201); });
  g.patch('/secrets/:id', async (c) => { const s = await vault.updateSecret(uuidParam(c), parse(secretUpdateSchema, await readJson(c))); await log(c, 'vault.secret.update', { secretId: s.id }); return c.json({ data: s }); });
  g.delete('/secrets/:id', async (c) => { await vault.deleteSecret(uuidParam(c)); await log(c, 'vault.secret.delete', { secretId: uuidParam(c) }); return c.body(null, 204); });
  g.get('/secrets/:id/history', async (c) => c.json({ data: await vault.secretHistory(uuidParam(c)) }));
  g.post('/secrets/:id/reveal', pinLimit, async (c) => { const out = await vault.reveal(uid(c), uuidParam(c), parse(schemas.pin, await readJson(c)).pin); await log(c, 'vault.reveal', { secretId: uuidParam(c) }); return c.json({ data: out }); });
  g.post('/secrets/:id/restore', pinLimit, async (c) => { const b = parse(schemas.restoreSecret, await readJson(c)); await vault.restoreSecretValue(uid(c), uuidParam(c), b.versionId, b.pin); await log(c, 'vault.secret.restore', { secretId: uuidParam(c) }); return c.json({ data: { ok: true } }); });
  g.post('/notes/:id/export', pinLimit, async (c) => { const out = await vault.exportNote(uid(c), uuidParam(c), parse(schemas.pin, await readJson(c)).pin); await log(c, 'vault.export', { noteId: uuidParam(c) }); return c.json({ data: out }); });
  const fileSchema = z.object({ name: z.string().min(1).max(200), mime: z.string().max(100), data: z.string().max(6_700_000).regex(/^[A-Za-z0-9+/]+=*$/) }).strict();
  g.get('/notes/:id/files', async (c) => c.json({ data: await vault.listFiles(uuidParam(c)) }));
  g.post('/notes/:id/files', bodyLimit({ maxSize: 7_000_000 }), async (c) => { const f = await vault.addFile(uuidParam(c), parse(fileSchema, await readJson(c))); await log(c, 'vault.file.add', { fileId: f.id }); return c.json({ data: f }, 201); });
  g.post('/files/:id/open', pinLimit, async (c) => { const out = await vault.openFile(uid(c), uuidParam(c), parse(schemas.pin, await readJson(c)).pin); await log(c, 'vault.file.open', { fileId: uuidParam(c) }); return c.json({ data: out }); });
  const withFileBytes = async (c, pin) => { const out = await vault.openFile(uid(c), uuidParam(c), pin); return { name: out.name, buffer: Buffer.from(out.data, 'base64') }; };
  const archiveFailure = (error) => { if (error instanceof ArchiveError) throw new AppError(422, error.code, error.message, error.details ?? []); throw error; };
  g.post('/files/:id/document-text', pinLimit, async (c) => { const { name, buffer } = await withFileBytes(c, parse(schemas.pin, await readJson(c)).pin); try { const text = extractDocumentText(buffer, name); await log(c, 'vault.file.extract', { fileId: uuidParam(c), kind: 'document' }); return c.json({ data: { name, text, characters: text.length } }); } catch (error) { archiveFailure(error); } });
  g.post('/files/:id/archive-list', pinLimit, async (c) => { const { name, buffer } = await withFileBytes(c, parse(schemas.pin, await readJson(c)).pin); try { const entries = inspectZipBuffer(buffer); await log(c, 'vault.file.archive.inspect', { fileId: uuidParam(c), entries: entries.length }); return c.json({ data: { name, entries } }); } catch (error) { archiveFailure(error); } });
  g.post('/files/:id/archive-extract', pinLimit, async (c) => { const b = parse(schemas.archiveEntry, await readJson(c)); const { name, buffer } = await withFileBytes(c, b.pin); try { const text = extractZipTextEntry(buffer, b.path); await log(c, 'vault.file.archive.extract', { fileId: uuidParam(c), entry: b.path }); return c.json({ data: { archive: name, name: b.path, text, characters: text.length } }); } catch (error) { archiveFailure(error); } });
  // eslint-disable-next-line no-control-regex -- control characters are matched on purpose
  g.post('/files/:id/archive-download', pinLimit, async (c) => { const b = parse(schemas.archiveEntry, await readJson(c)); const { buffer } = await withFileBytes(c, b.pin); try { const file = extractZipEntryBuffer(buffer, b.path); const safeName = file.name.split('/').pop().replace(/[\x00-\x1f\x7f]/g, '_'); const fallback = safeName.replace(/[^\x20-\x7e\w.-]/g, '_').replace(/["\\]/g, '_'); await log(c, 'vault.file.archive.download', { fileId: uuidParam(c), entry: b.path }); return new Response(file.data, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`, 'Cache-Control': 'no-store' } }); } catch (error) { archiveFailure(error); } });
  g.delete('/files/:id', async (c) => { await vault.deleteFile(uuidParam(c)); await log(c, 'vault.file.delete', { fileId: uuidParam(c) }); return c.body(null, 204); });
  g.get('/expiring', async (c) => c.json({ data: await vault.expiring(parse(expiringQuerySchema, c.req.query()).days) }));
  g.post('/backup', pinLimit, async (c) => { const b = parse(schemas.backup, await readJson(c)); const file = await vault.createBackup(uid(c), b.pin, b.passphrase); await log(c, 'vault.backup'); return new Response(file, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="hamxell-${new Date().toISOString().slice(0, 10)}.hxcvault"`, 'Cache-Control': 'no-store' } }); });
  g.post('/backup/verify', bodyLimit({ maxSize: 12_000_000 }), pinLimit, async (c) => { const b = parse(schemas.verify, await readJson(c)); return c.json({ data: await vault.verifyBackup(b.archive, b.passphrase) }); });
  g.post('/backup/restore', bodyLimit({ maxSize: 12_000_000 }), pinLimit, async (c) => { const b = parse(schemas.restore, await readJson(c)); const out = await vault.restoreBackup(uid(c), b.pin, b.archive, b.passphrase); await log(c, 'vault.restore', out); return c.json({ data: out }); });
  r.route('/', g);
  return r;
}
