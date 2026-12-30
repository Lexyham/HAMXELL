import { hash, verify } from '@node-rs/argon2';
import { and, eq, isNull, gt, ne, sql } from 'drizzle-orm';
import { users, sessions, recoveryCodes } from '../../database/schema.js';
import { AppError, unauthorized } from '../../core/errors.js';
import crypto from 'node:crypto';
import { sha256, randomToken, hmac, encrypt, decrypt, matchTotpStep, newTotpSecret, timingSafeEqualStr } from '../../core/crypto.js';

const MAX_FAILS = 5; const LOCK_MS = 15 * 60_000;
let dummyHash;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const newRecoveryCode = () => { const b = crypto.randomBytes(10); const c = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join(''); return `${c.slice(0, 5)}-${c.slice(5)}`; };

export function createAuthService({ db, config }) {
  const hashPassword = (pw) => hash(pw);
  const csrfTokenFor = (s) => hmac(s.csrfSecret, `csrf:${s.id}`);

  async function secondFactor(u, code) {
    if (/^\d{6}$/.test(code)) {
      const step = matchTotpStep(decrypt(u.totpSecretEnc, config.MASTER_ENCRYPTION_KEY), code);
      if (step === null || step <= u.totpLastStep) return null;
      const upd = await db.update(users).set({ totpLastStep: step }).where(and(eq(users.id, u.id), sql`${users.totpLastStep} < ${step}`)).returning({ id: users.id });
      return upd.length ? 'totp' : null;
    }
    return (await consumeRecoveryCode(u.id, code)) ? 'recovery' : null;
  }
  const recoveryHash = (code) => hmac(config.SERVER_SECRET, `recovery:${code.trim().toLowerCase()}`);
  async function consumeRecoveryCode(userId, code) {
    const rows = await db.update(recoveryCodes).set({ usedAt: new Date() })
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.codeHash, recoveryHash(code)), isNull(recoveryCodes.usedAt))).returning({ id: recoveryCodes.id });
    return rows.length === 1;
  }
  async function issueRecoveryCodes(userId) {
    const codes = Array.from({ length: 10 }, newRecoveryCode);
    await db.transaction(async (tx) => {
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
      await tx.insert(recoveryCodes).values(codes.map((c) => ({ userId, codeHash: recoveryHash(c) })));
    });
    return codes;
  }
  const revokeOtherSessions = (userId, keepId) => db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), keepId ? ne(sessions.id, keepId) : sql`true`, isNull(sessions.revokedAt)));

  return {
    hashPassword, csrfTokenFor, consumeRecoveryCode, secondFactor, revokeOtherSessions,

    async checkPassword(userId, password) {
      const [u] = await db.select().from(users).where(eq(users.id, userId));
      if (!password || !(await verify(u.passwordHash, String(password)).catch(() => false))) throw new AppError(403, 'REAUTH_FAILED', 'Password incorrect');
    },

    async reauth(userId, { password = '', totp = '' } = {}) {
      const [u] = await db.select().from(users).where(eq(users.id, userId));
      if (!password || !(await verify(u.passwordHash, String(password)).catch(() => false))) throw new AppError(403, 'REAUTH_FAILED', 'Password incorrect');
      if (u.totpEnabled) {
        if (!totp) throw new AppError(403, 'TOTP_REQUIRED', 'Two-factor code or recovery code required');
        if (!(await secondFactor(u, String(totp)))) throw new AppError(403, 'REAUTH_FAILED', 'Two-factor code incorrect');
      }
    },

    async createOwner(email, password) {
      if (password.length < 12) throw new AppError(422, 'WEAK_PASSWORD', 'Password must be at least 12 characters');
      const [u] = await db.insert(users).values({ email: email.toLowerCase(), passwordHash: await hashPassword(password), role: 'OWNER' }).returning();
      return u;
    },

    async login({ email, password, totp, userAgentFamily }) {
      const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
      dummyHash ??= await hashPassword('dummy-password-for-timing');
      if (!u) { await verify(dummyHash, password).catch(() => {}); throw unauthorized('Invalid credentials'); }
      if (u.lockedUntil && u.lockedUntil > new Date()) throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
      const fail = async () => {
        const n = u.failedLogins + 1;
        await db.update(users).set({ failedLogins: n >= MAX_FAILS ? 0 : n, lockedUntil: n >= MAX_FAILS ? new Date(Date.now() + LOCK_MS) : null }).where(eq(users.id, u.id));
        throw unauthorized('Invalid credentials');
      };
      if (!(await verify(u.passwordHash, password).catch(() => false))) return fail();
      let usedRecovery = false;
      if (u.totpEnabled) {
        if (!totp) throw new AppError(401, 'TOTP_REQUIRED', 'Two-factor code required');
        const kind = await secondFactor(u, totp);
        if (!kind) return fail();
        usedRecovery = kind === 'recovery';
      }
      await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, u.id));
      const token = randomToken(32);
      const [s] = await db.insert(sessions).values({
        userId: u.id, tokenHash: sha256(token), csrfSecret: randomToken(32), userAgentFamily,
        expiresAt: new Date(Date.now() + config.SESSION_ABSOLUTE_HOURS * 3600_000),
      }).returning();
      return { token, session: s, user: u, usedRecovery };
    },

    async authenticate(token) {
      if (!token) return null;
      const [row] = await db.select({ s: sessions, u: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.tokenHash, sha256(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()))).limit(1);
      if (!row) return null;
      if (Date.now() - row.s.lastSeenAt.getTime() > config.SESSION_IDLE_MINUTES * 60_000) {
        await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, row.s.id));
        return null;
      }
      await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.s.id));
      return { session: row.s, user: row.u };
    },

    verifyCsrf(session, presented) { return !!presented && timingSafeEqualStr(csrfTokenFor(session), presented); },

    async logout(sessionId) { await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId)); },

    async totpSetup(userId) {
      const secret = newTotpSecret();
      await db.update(users).set({ totpSecretEnc: encrypt(secret, config.MASTER_ENCRYPTION_KEY), totpEnabled: false }).where(eq(users.id, userId));
      return { secret, otpauthUrl: `otpauth://totp/HAMXELL:owner?secret=${secret}&issuer=HAMXELL` };
    },
    async totpConfirm(userId, code, currentSessionId) {
      const [u] = await db.select().from(users).where(eq(users.id, userId));
      if (!u?.totpSecretEnc) throw new AppError(409, 'TOTP_NOT_STARTED', 'Start TOTP setup first');
      const step = matchTotpStep(decrypt(u.totpSecretEnc, config.MASTER_ENCRYPTION_KEY), code);
      if (step === null) throw new AppError(422, 'TOTP_INVALID', 'Invalid code');
      await db.update(users).set({ totpEnabled: true, totpLastStep: step }).where(eq(users.id, userId));
      await revokeOtherSessions(userId, currentSessionId);
      return { recoveryCodes: await issueRecoveryCodes(userId) };
    },

    async regenerateRecoveryCodes(userId, password) {
      const [u] = await db.select().from(users).where(eq(users.id, userId));
      if (!u.totpEnabled) throw new AppError(409, 'TOTP_NOT_ENABLED', 'Enable two-factor authentication first');
      if (!(await verify(u.passwordHash, password).catch(() => false))) throw new AppError(403, 'REAUTH_FAILED', 'Password incorrect');
      return { recoveryCodes: await issueRecoveryCodes(userId) };
    },
    async recoveryCodesRemaining(userId) {
      const [{ n }] = await db.select({ n: sql`count(*)::int` }).from(recoveryCodes).where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
      return n;
    },

    async changePassword(userId, currentPassword, newPassword, currentSessionId) {
      const [u] = await db.select().from(users).where(eq(users.id, userId));
      if (!(await verify(u.passwordHash, currentPassword).catch(() => false))) throw new AppError(403, 'REAUTH_FAILED', 'Current password incorrect');
      if (newPassword.length < 12) throw new AppError(422, 'WEAK_PASSWORD', 'Password must be at least 12 characters');
      if (newPassword === currentPassword) throw new AppError(422, 'WEAK_PASSWORD', 'New password must differ from the current one');
      await db.update(users).set({ passwordHash: await hashPassword(newPassword), updatedAt: new Date() }).where(eq(users.id, userId));
      await revokeOtherSessions(userId, currentSessionId);
    },

    async resetOwnerAccess(email, newPassword, { disableTotp = false } = {}) {
      if (newPassword.length < 12) throw new AppError(422, 'WEAK_PASSWORD', 'Password must be at least 12 characters');
      const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
      if (!u) throw new AppError(404, 'NOT_FOUND', 'No such user');
      await db.update(users).set({ passwordHash: await hashPassword(newPassword), failedLogins: 0, lockedUntil: null, ...(disableTotp ? { totpEnabled: false, totpSecretEnc: null } : {}) }).where(eq(users.id, u.id));
      await revokeOtherSessions(u.id, null);
      return u;
    },
  };
}
