import crypto from 'node:crypto';
import { hash, verify, hashRaw, Algorithm } from '@node-rs/argon2';
import { and, eq, isNull, isNotNull, desc, sql, ilike, or, lte, inArray } from 'drizzle-orm';
import { vaultKeys, vaultSettings, vaultAttachments, vaultNotes, vaultSecrets, vaultNoteVersions, vaultSecretVersions, vaultSecurityEvents, vaultEnvironments, sessions, projects } from '../../database/schema.js';
import { AppError, notFound, conflict } from '../../core/errors.js';
import { encrypt, decrypt } from '../../core/crypto.js';

const MAX_PIN_FAILS = 5; const PIN_LOCK_MS = 15 * 60_000;
const MASK = '••••••••';
const KDF = { memoryCost: 65536, timeCost: 3, parallelism: 1, outputLen: 32, algorithm: Algorithm.Argon2id };

export function createVaultService({ db, config, auth, scanner, storage, requireScanner = false }) {
  const MK = config.MASTER_ENCRYPTION_KEY;

  async function activeKey() {
    const [k] = await db.select().from(vaultKeys).orderBy(desc(vaultKeys.version)).limit(1);
    if (k) return k;
    const dek = crypto.randomBytes(32).toString('base64');
    try { const [n] = await db.insert(vaultKeys).values({ wrappedDek: encrypt(dek, MK), version: 1 }).returning(); return n; }
    catch { return (await db.select().from(vaultKeys).limit(1))[0]; }
  }
  const dekOf = (k) => decrypt(k.wrappedDek, MK);
  const sealSecret = async (plain) => { const k = await activeKey(); return { ciphertext: encrypt(plain, dekOf(k)), keyVersion: k.version }; };
  const openSecret = async (ciphertext) => decrypt(ciphertext, dekOf(await activeKey()));

  const event = (type, severity = 'info', metadata = {}) => db.insert(vaultSecurityEvents).values({ type, severity, metadata });

  async function checkPin(userId, pin) {
    const [st] = await db.select().from(vaultSettings).where(eq(vaultSettings.userId, userId));
    if (!st) throw new AppError(409, 'PIN_NOT_SET', 'Set a Vault PIN first');
    if (st.pinLockedUntil && st.pinLockedUntil > new Date()) throw new AppError(429, 'PIN_LOCKED', 'Too many wrong PINs. Try again later.');
    if (typeof pin === 'string' && await verify(st.pinHash, pin).catch(() => false)) {
      if (st.pinFailed) await db.update(vaultSettings).set({ pinFailed: 0, pinLockedUntil: null }).where(eq(vaultSettings.userId, userId));
      return;
    }
    const n = st.pinFailed + 1; const lock = n >= MAX_PIN_FAILS;
    await db.update(vaultSettings).set({ pinFailed: lock ? 0 : n, pinLockedUntil: lock ? new Date(Date.now() + PIN_LOCK_MS) : null }).where(eq(vaultSettings.userId, userId));
    await event(lock ? 'PIN_LOCKOUT' : 'UNLOCK_FAILED', lock ? 'high' : 'warn');
    throw new AppError(403, 'PIN_INVALID', 'Incorrect PIN');
  }
  const lockAllSessions = (userId) => db.update(sessions).set({ vaultUnlockedAt: null, vaultLastActiveAt: null }).where(eq(sessions.userId, userId));

  const noteView = (n, secrets) => ({
    id: n.id, title: n.title, body: n.body, projectId: n.projectId, tags: n.tags, version: n.version,
    createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString(),
    secrets: secrets.map(secretView),
  });
  const secretView = (s) => ({ id: s.id, label: s.label, environment: s.environment, masked: MASK, expiresAt: s.expiresAt?.toISOString() ?? null,
    expired: !!s.expiresAt && s.expiresAt < new Date(), updatedAt: s.updatedAt.toISOString(), lastRevealedAt: s.lastRevealedAt?.toISOString() ?? null });

  async function snapshot(tx, note, summary) {
    await tx.insert(vaultNoteVersions).values({ noteId: note.id, version: note.version, title: note.title, body: note.body, changeSummary: summary });
  }
  async function assertProject(id) {
    if (!id) return;
    const [p] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), isNull(projects.deletedAt)));
    if (!p) throw new AppError(422, 'VALIDATION_FAILED', 'Unknown project', [{ path: 'projectId', message: 'project does not exist' }]);
  }
  const getNoteRow = async (id) => { const [n] = await db.select().from(vaultNotes).where(and(eq(vaultNotes.id, id), isNull(vaultNotes.deletedAt))); if (!n) throw notFound('note'); return n; };

  const svc = {
    async status(userId, session) {
      const [st] = await db.select().from(vaultSettings).where(eq(vaultSettings.userId, userId));
      const unlocked = svc.isUnlocked(session);
      return { pinSet: !!st, unlocked, idleSeconds: config.VAULT_IDLE_SECONDS, lockedUntil: st?.pinLockedUntil && st.pinLockedUntil > new Date() ? st.pinLockedUntil.toISOString() : null };
    },
    isUnlocked: (s) => !!s.vaultUnlockedAt && !!s.vaultLastActiveAt && Date.now() - new Date(s.vaultLastActiveAt).getTime() < config.VAULT_IDLE_SECONDS * 1000,
    async touch(sessionId) { await db.update(sessions).set({ vaultLastActiveAt: new Date() }).where(eq(sessions.id, sessionId)); },

    async setupPin(userId, { password, pin }) {
      const [exists] = await db.select().from(vaultSettings).where(eq(vaultSettings.userId, userId));
      if (exists) throw conflict('PIN_ALREADY_SET', 'A Vault PIN already exists; use the reset flow');
      await auth.checkPassword(userId, password);
      await db.insert(vaultSettings).values({ userId, pinHash: await hash(pin) });
      await activeKey(); await event('PIN_SET');
    },
    async resetPin(userId, { password, totp, newPin }) {
      await auth.reauth(userId, { password, totp });
      const pinHash = await hash(newPin);
      await db.insert(vaultSettings).values({ userId, pinHash }).onConflictDoUpdate({ target: vaultSettings.userId, set: { pinHash, pinFailed: 0, pinLockedUntil: null, updatedAt: new Date() } });
      await lockAllSessions(userId);
      await event('PIN_RESET', 'high');
    },
    async unlock(userId, sessionId, pin) {
      await checkPin(userId, pin);
      const now = new Date(); await db.update(sessions).set({ vaultUnlockedAt: now, vaultLastActiveAt: now }).where(eq(sessions.id, sessionId));
      await event('UNLOCK');
    },
    async lock(sessionId) { await db.update(sessions).set({ vaultUnlockedAt: null, vaultLastActiveAt: null }).where(eq(sessions.id, sessionId)); },

    async createNote(input) {
      await assertProject(input.projectId);
      const sealed = await Promise.all(input.secrets.map((s) => sealSecret(s.value)));
      return db.transaction(async (tx) => {
        const [n] = await tx.insert(vaultNotes).values({ title: input.title, body: input.body, projectId: input.projectId, tags: input.tags }).returning();
        const rows = input.secrets.length ? await tx.insert(vaultSecrets).values(input.secrets.map((s, i) => ({ noteId: n.id, label: s.label, environment: s.environment, expiresAt: s.expiresAt ? new Date(s.expiresAt) : null, ...sealed[i] }))).returning() : [];
        return noteView(n, rows);
      });
    },
    async listNotes({ q = '', projectId = '', environment = '' } = {}) {
      const conds = [isNull(vaultNotes.deletedAt)];
      if (q) { const like = `%${String(q).replace(/[%_\\]/g, '\\$&')}%`; conds.push(or(ilike(vaultNotes.title, like), ilike(vaultNotes.body, like), sql`${vaultNotes.tags}::text ilike ${like}`)); }
      if (projectId) conds.push(eq(vaultNotes.projectId, projectId));
      if (environment) conds.push(sql`exists (select 1 from vault_secrets s where s.note_id = ${vaultNotes.id} and s.environment = ${environment})`);
      const notes = await db.select().from(vaultNotes).where(and(...conds)).orderBy(desc(vaultNotes.updatedAt)).limit(200);
      const secs = notes.length ? await db.select().from(vaultSecrets).where(inArray(vaultSecrets.noteId, notes.map((n) => n.id))) : [];
      return notes.map((n) => noteView(n, secs.filter((s) => s.noteId === n.id && (!environment || s.environment === environment))));
    },
    async getNote(id) { const n = await getNoteRow(id); return noteView(n, await db.select().from(vaultSecrets).where(eq(vaultSecrets.noteId, id))); },
    async updateNote(id, { expectedVersion, ...patch }) {
      await assertProject(patch.projectId);
      const cur = await getNoteRow(id);
      if (cur.version !== expectedVersion) throw conflict('VERSION_CONFLICT', 'Note was modified elsewhere', { currentVersion: cur.version });
      return db.transaction(async (tx) => {
        await snapshot(tx, cur, { fields: Object.keys(patch) });
        const [n] = await tx.update(vaultNotes).set({ ...patch, version: cur.version + 1, updatedAt: new Date() }).where(and(eq(vaultNotes.id, id), eq(vaultNotes.version, expectedVersion))).returning();
        if (!n) throw conflict('VERSION_CONFLICT', 'Note was modified elsewhere');
        return noteView(n, await tx.select().from(vaultSecrets).where(eq(vaultSecrets.noteId, id)));
      });
    },
    async deleteNote(id) { const r = await db.update(vaultNotes).set({ deletedAt: new Date() }).where(and(eq(vaultNotes.id, id), isNull(vaultNotes.deletedAt))).returning({ id: vaultNotes.id }); if (!r.length) throw notFound('note'); },

    async listVersions(noteId) {
      await getNoteRow(noteId);
      return (await db.select().from(vaultNoteVersions).where(eq(vaultNoteVersions.noteId, noteId)).orderBy(desc(vaultNoteVersions.version)))
        .map((v) => ({ version: v.version, title: v.title, body: v.body, changeSummary: v.changeSummary, createdAt: v.createdAt.toISOString() }));
    },
    async restoreVersion(noteId, version) {
      const cur = await getNoteRow(noteId);
      const [v] = await db.select().from(vaultNoteVersions).where(and(eq(vaultNoteVersions.noteId, noteId), eq(vaultNoteVersions.version, version)));
      if (!v) throw notFound('version');
      return svc.updateNote(noteId, { title: v.title, body: v.body, expectedVersion: cur.version });
    },

    async addSecret(noteId, input) {
      const cur = await getNoteRow(noteId); const sealed = await sealSecret(input.value);
      return db.transaction(async (tx) => {
        await snapshot(tx, cur, { secretsAdded: [input.label] });
        const [s] = await tx.insert(vaultSecrets).values({ noteId, label: input.label, environment: input.environment, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null, ...sealed }).returning();
        await tx.update(vaultNotes).set({ version: cur.version + 1, updatedAt: new Date() }).where(eq(vaultNotes.id, noteId));
        return secretView(s);
      });
    },
    async updateSecret(secretId, { value, ...meta }) {
      const [s] = await db.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)); if (!s) throw notFound('secret');
      const cur = await getNoteRow(s.noteId); const sealed = value !== undefined ? await sealSecret(value) : null;
      return db.transaction(async (tx) => {
        await snapshot(tx, cur, { secretsChanged: [s.label], valueReplaced: value !== undefined });
        if (sealed) await tx.insert(vaultSecretVersions).values({ secretId, ciphertext: s.ciphertext, keyVersion: s.keyVersion });
        const set = { ...(meta.label ? { label: meta.label } : {}), ...(meta.environment ? { environment: meta.environment } : {}), ...('expiresAt' in meta ? { expiresAt: meta.expiresAt ? new Date(meta.expiresAt) : null } : {}), ...(sealed ?? {}), updatedAt: new Date() };
        const [u] = await tx.update(vaultSecrets).set(set).where(eq(vaultSecrets.id, secretId)).returning();
        await tx.update(vaultNotes).set({ version: cur.version + 1, updatedAt: new Date() }).where(eq(vaultNotes.id, s.noteId));
        return secretView(u);
      });
    },
    async deleteSecret(secretId) {
      const [s] = await db.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)); if (!s) throw notFound('secret');
      const cur = await getNoteRow(s.noteId);
      await db.transaction(async (tx) => { await snapshot(tx, cur, { secretsRemoved: [s.label] }); await tx.delete(vaultSecrets).where(eq(vaultSecrets.id, secretId)); await tx.update(vaultNotes).set({ version: cur.version + 1, updatedAt: new Date() }).where(eq(vaultNotes.id, s.noteId)); });
    },
    async secretHistory(secretId) {
      return (await db.select({ id: vaultSecretVersions.id, createdAt: vaultSecretVersions.createdAt }).from(vaultSecretVersions).where(eq(vaultSecretVersions.secretId, secretId)).orderBy(desc(vaultSecretVersions.createdAt)))
        .map((v) => ({ id: v.id, replacedAt: v.createdAt.toISOString(), masked: MASK }));
    },
    async restoreSecretValue(userId, secretId, versionId, pin) {
      await checkPin(userId, pin);
      const [old] = await db.select().from(vaultSecretVersions).where(and(eq(vaultSecretVersions.id, versionId), eq(vaultSecretVersions.secretId, secretId))); if (!old) throw notFound('version');
      const [cur] = await db.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId));
      await db.transaction(async (tx) => {
        await tx.insert(vaultSecretVersions).values({ secretId, ciphertext: cur.ciphertext, keyVersion: cur.keyVersion });
        await tx.update(vaultSecrets).set({ ciphertext: old.ciphertext, keyVersion: old.keyVersion, updatedAt: new Date() }).where(eq(vaultSecrets.id, secretId));
      });
      await event('SECRET_RESTORED', 'warn', { secretId, label: cur.label });
    },
    async reveal(userId, secretId, pin) {
      await checkPin(userId, pin);
      const [s] = await db.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)); if (!s) throw notFound('secret');
      const value = await openSecret(s.ciphertext);
      await db.update(vaultSecrets).set({ lastRevealedAt: new Date() }).where(eq(vaultSecrets.id, secretId));
      await event('REVEAL', 'info', { secretId, label: s.label, environment: s.environment });
      return { value };
    },
    async migrateLegacyAttachments(limit = 100) {
      if (!storage) return { migrated: 0, skipped: true };
      let migrated = 0;
      for (;;) {
        const rows = await db.select().from(vaultAttachments).where(and(isNull(vaultAttachments.storageKey), isNotNull(vaultAttachments.ciphertext))).limit(limit);
        if (!rows.length) break;
        for (const row of rows) {
          const key = `vault/${row.id.slice(0, 2)}/${row.id}.enc`;
          await storage.put(key, Buffer.from(row.ciphertext, 'utf8'));
          const updated = await db.update(vaultAttachments).set({ storageKey: key, ciphertext: null, keyVersion: null }).where(and(eq(vaultAttachments.id, row.id), isNull(vaultAttachments.storageKey))).returning({ id: vaultAttachments.id });
          if (!updated.length) await storage.remove(key).catch(() => {}); else migrated++;
        }
        if (rows.length < limit) break;
      }
      return { migrated, skipped: false };
    },
    async listFiles(noteId) {
      await getNoteRow(noteId);
      return db.select({ id: vaultAttachments.id, name: vaultAttachments.name, size: vaultAttachments.size, mime: vaultAttachments.mime, createdAt: vaultAttachments.createdAt }).from(vaultAttachments).where(eq(vaultAttachments.noteId, noteId)).orderBy(vaultAttachments.createdAt);
    },
    async addFile(noteId, { name, mime, data }) {
      await getNoteRow(noteId);
      const size = Buffer.from(data, 'base64').length;
      if (!size || size > 5_000_000) throw new AppError(422, 'VALIDATION_FAILED', 'Files must be between 1 byte and 5 MB', []);
      const ext = String(name).split('.').pop().toLowerCase();
      const allowed = new Set(['png','jpg','jpeg','gif','webp','avif','pdf','doc','docx','xlsx','pptx','rtf','odt','ods','odp','txt','md','csv','json','xml','yaml','yml','toml','ini','conf','env','js','mjs','cjs','ts','tsx','jsx','py','rb','go','rs','java','kt','swift','c','h','cpp','hpp','cs','php','sh','bash','sql','html','css','scss','zip','gz','tar','7z','mp3','wav','ogg','m4a','aac','flac','webm','mp4']);
      if (!allowed.has(ext) || /\.(?:exe|dll|so|dylib|com|msi|bat|cmd|ps1|jar|class)$/i.test(name)) throw new AppError(422, 'FILE_REJECTED', 'This file type is not supported by the Vault', []);
      if (scanner) { const v = await scanner.scan(Buffer.from(data, 'base64')); if (v.status !== 'CLEAN') throw new AppError(422, 'FILE_REJECTED', 'The file did not pass the malware check', []); }
      else if (requireScanner) throw new AppError(503, 'FILE_SCAN_UNAVAILABLE', 'Secure file scanning is unavailable; upload has been refused', []);
      // eslint-disable-next-line no-control-regex -- control characters are matched on purpose
      const safeName = String(name).split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 180);
      if (!safeName) throw new AppError(422, 'VALIDATION_FAILED', 'A safe filename is required', []);
      const sealed = await sealSecret(data);
      const id = crypto.randomUUID();
      const storageKey = `vault/${id.slice(0, 2)}/${id}.enc`;
      if (storage) await storage.put(storageKey, Buffer.from(sealed.ciphertext, 'utf8'));
      try {
        const [row] = await db.insert(vaultAttachments).values({ id, noteId, name: safeName, mime, size, storageKey: storage ? storageKey : null, ...(storage ? {} : sealed) }).returning({ id: vaultAttachments.id });
        return row;
      } catch (error) { if (storage) await storage.remove(storageKey).catch(() => {}); throw error; }
    },
    async openFile(userId, fileId, pin) {
      await checkPin(userId, pin);
      const [f] = await db.select().from(vaultAttachments).where(eq(vaultAttachments.id, fileId));
      if (!f) throw notFound('file');
      await getNoteRow(f.noteId);
      if (!f.storageKey && f.ciphertext && storage) {
        const key = `vault/${f.id.slice(0, 2)}/${f.id}.enc`; await storage.put(key, Buffer.from(f.ciphertext, 'utf8'));
        const moved = await db.update(vaultAttachments).set({ storageKey: key, ciphertext: null, keyVersion: null }).where(and(eq(vaultAttachments.id, f.id), isNull(vaultAttachments.storageKey))).returning({ id: vaultAttachments.id });
        if (moved.length) { f.storageKey = key; f.ciphertext = null; } else { await storage.remove(key).catch(() => {}); const [fresh] = await db.select().from(vaultAttachments).where(eq(vaultAttachments.id, fileId)); f.storageKey = fresh?.storageKey ?? null; f.ciphertext = fresh?.ciphertext ?? null; }
      }
      const encrypted = f.storageKey && storage ? (await storage.get(f.storageKey)).toString('utf8') : f.ciphertext;
      if (!encrypted) throw new AppError(500, 'ATTACHMENT_UNAVAILABLE', 'Encrypted attachment data is unavailable');
      return { name: f.name, data: await openSecret(encrypted) };
    },
    async deleteFile(fileId) {
      const [f] = await db.select().from(vaultAttachments).where(eq(vaultAttachments.id, fileId));
      if (!f) throw notFound('file');
      await db.delete(vaultAttachments).where(eq(vaultAttachments.id, fileId));
      if (f.storageKey && storage) await storage.remove(f.storageKey);
    },
    async listEnvironments(userId, projectId = null) {
      const rows = await db.select({ environment: vaultEnvironments.environment, updatedAt: vaultEnvironments.updatedAt })
        .from(vaultEnvironments).where(and(eq(vaultEnvironments.userId, userId), projectId ? eq(vaultEnvironments.projectId, projectId) : isNull(vaultEnvironments.projectId)))
        .orderBy(vaultEnvironments.environment);
      return rows.map((r) => ({ environment: r.environment, configured: true, masked: MASK, updatedAt: r.updatedAt.toISOString() }));
    },
    async saveEnvironment(userId, projectId, environment, values) {
      await assertProject(projectId);
      const sealed = await sealSecret(JSON.stringify(values));
      const row = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vault-env:${userId}:${projectId ?? 'global'}:${environment}`}))`);
        const scope = [eq(vaultEnvironments.userId, userId), eq(vaultEnvironments.environment, environment), projectId ? eq(vaultEnvironments.projectId, projectId) : isNull(vaultEnvironments.projectId)];
        const [existing] = await tx.select().from(vaultEnvironments).where(and(...scope));
        if (existing) return (await tx.update(vaultEnvironments).set({ ...sealed, updatedAt: new Date() }).where(eq(vaultEnvironments.id, existing.id)).returning({ environment: vaultEnvironments.environment, updatedAt: vaultEnvironments.updatedAt }))[0];
        return (await tx.insert(vaultEnvironments).values({ userId, projectId, environment, ...sealed }).returning({ environment: vaultEnvironments.environment, updatedAt: vaultEnvironments.updatedAt }))[0];
      });
      await event('ENVIRONMENT_CONFIG_UPDATED', 'warn', { environment, projectId: projectId ?? null, keys: Object.keys(values).length });
      return { environment: row.environment, configured: true, masked: MASK, updatedAt: row.updatedAt.toISOString() };
    },
    async revealEnvironment(userId, projectId, environment, pin) {
      await checkPin(userId, pin);
      const conditions = [eq(vaultEnvironments.userId, userId), eq(vaultEnvironments.environment, environment)];
      conditions.push(projectId ? eq(vaultEnvironments.projectId, projectId) : isNull(vaultEnvironments.projectId));
      const [row] = await db.select().from(vaultEnvironments).where(and(...conditions));
      if (!row) throw notFound('environment configuration');
      await event('ENVIRONMENT_CONFIG_REVEALED', 'high', { environment, projectId: projectId ?? null });
      return { environment, values: JSON.parse(await openSecret(row.ciphertext)) };
    },
    async deleteEnvironment(userId, projectId, environment) {
      const conditions = [eq(vaultEnvironments.userId, userId), eq(vaultEnvironments.environment, environment)];
      conditions.push(projectId ? eq(vaultEnvironments.projectId, projectId) : isNull(vaultEnvironments.projectId));
      await db.delete(vaultEnvironments).where(and(...conditions));
      await event('ENVIRONMENT_CONFIG_DELETED', 'warn', { environment, projectId: projectId ?? null });
    },
    async expiring(days = 30) {
      const horizon = new Date(Date.now() + days * 86400_000);
      const rows = await db.select({ s: vaultSecrets, title: vaultNotes.title }).from(vaultSecrets).innerJoin(vaultNotes, eq(vaultNotes.id, vaultSecrets.noteId))
        .where(and(isNotNull(vaultSecrets.expiresAt), lte(vaultSecrets.expiresAt, horizon), isNull(vaultNotes.deletedAt))).orderBy(vaultSecrets.expiresAt);
      return rows.map(({ s, title }) => ({ ...secretView(s), noteId: s.noteId, noteTitle: title }));
    },

    async exportNote(userId, noteId, pin) {
      await checkPin(userId, pin);
      const n = await getNoteRow(noteId); const secs = await db.select().from(vaultSecrets).where(eq(vaultSecrets.noteId, noteId));
      const out = { format: 'hamxell-note-export', version: 1, title: n.title, body: n.body, tags: n.tags, exportedAt: new Date().toISOString(),
        secrets: await Promise.all(secs.map(async (s) => ({ label: s.label, environment: s.environment, expiresAt: s.expiresAt?.toISOString() ?? null, value: await openSecret(s.ciphertext) }))) };
      await event('EXPORT', 'warn', { noteId, secrets: secs.length });
      return out;
    },
    async createBackup(userId, pin, passphrase) {
      await checkPin(userId, pin);
      const notes = await db.select().from(vaultNotes).where(isNull(vaultNotes.deletedAt));
      const secs = await db.select().from(vaultSecrets);
      const payload = { format: 'hamxell-vault', version: 1, createdAt: new Date().toISOString(),
        notes: await Promise.all(notes.map(async (n) => ({ id: n.id, title: n.title, body: n.body, tags: n.tags, projectId: n.projectId, createdAt: n.createdAt.toISOString(),
          secrets: await Promise.all(secs.filter((s) => s.noteId === n.id).map(async (s) => ({ label: s.label, environment: s.environment, expiresAt: s.expiresAt?.toISOString() ?? null, value: await openSecret(s.ciphertext) }))) }))) };
      const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
      const key = Buffer.from(await hashRaw(passphrase, { ...KDF, salt }));
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const header = { magic: 'HXCVAULT', v: 1, kdf: { alg: 'argon2id', m: KDF.memoryCost, t: KDF.timeCost, p: KDF.parallelism, salt: salt.toString('base64') }, iv: iv.toString('base64') };
      c.setAAD(Buffer.from(JSON.stringify(header)));
      const ct = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
      await event('BACKUP', 'warn', { notes: notes.length, secrets: secs.length });
      return JSON.stringify({ ...header, tag: c.getAuthTag().toString('base64'), data: ct.toString('base64') });
    },
    async openBackup(archive, passphrase) {
      let a; try { a = JSON.parse(archive); } catch { throw new AppError(422, 'BACKUP_INVALID', 'Not a valid .hxcvault archive'); }
      if (a?.magic !== 'HXCVAULT' || a.v !== 1 || a.kdf?.alg !== 'argon2id') throw new AppError(422, 'BACKUP_INVALID', 'Not a valid .hxcvault archive');
      if (a.kdf.m > 262144 || a.kdf.t > 10 || a.kdf.p > 4) throw new AppError(422, 'BACKUP_INVALID', 'Unsupported KDF parameters');
      try {
        const { tag, data, ...header } = a;
        const key = Buffer.from(await hashRaw(passphrase, { memoryCost: a.kdf.m, timeCost: a.kdf.t, parallelism: a.kdf.p, outputLen: 32, algorithm: Algorithm.Argon2id, salt: Buffer.from(a.kdf.salt, 'base64') }));
        const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(a.iv, 'base64')); d.setAAD(Buffer.from(JSON.stringify(header))); d.setAuthTag(Buffer.from(tag, 'base64'));
        const payload = JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'));
        if (payload.format !== 'hamxell-vault' || !Array.isArray(payload.notes)) throw new Error('shape');
        return payload;
      } catch { throw new AppError(422, 'BACKUP_DECRYPT_FAILED', 'Wrong passphrase or the archive is corrupted'); }
    },
    async verifyBackup(archive, passphrase) {
      const p = await svc.openBackup(archive, passphrase);
      return { ok: true, createdAt: p.createdAt, notes: p.notes.length, secrets: p.notes.reduce((n, x) => n + x.secrets.length, 0) };
    },
    async restoreBackup(userId, pin, archive, passphrase) {
      await checkPin(userId, pin);
      const p = await svc.openBackup(archive, passphrase);
      const known = new Set((await db.select({ id: projects.id }).from(projects)).map((r) => r.id));
      let notes = 0; let secrets = 0;
      for (const n of p.notes) {
        await svc.createNote({ title: `${n.title} (restored)`, body: n.body ?? '', projectId: known.has(n.projectId) ? n.projectId : null, tags: n.tags ?? [], secrets: (n.secrets ?? []).map((s) => ({ label: s.label, environment: s.environment, value: s.value, expiresAt: s.expiresAt ?? null })) });
        notes++; secrets += (n.secrets ?? []).length;
      }
      await event('RESTORE', 'high', { notes, secrets });
      return { notes, secrets };
    },
  };
  return svc;
}

export async function rotateMasterKey(db, oldKeyB64, newKeyB64) {
  if (Buffer.from(newKeyB64, 'base64').length !== 32) throw new Error('new key must be 32 bytes (base64)');
  await db.transaction(async (tx) => {
    const keys = await tx.select().from(vaultKeys);
    for (const k of keys) {
      const dek = decrypt(k.wrappedDek, oldKeyB64);
      await tx.update(vaultKeys).set({ wrappedDek: encrypt(dek, newKeyB64) }).where(eq(vaultKeys.id, k.id));
    }
    await tx.insert(vaultSecurityEvents).values({ type: 'KEY_ROTATED', severity: 'high', metadata: { keys: keys.length } });
  });
}
