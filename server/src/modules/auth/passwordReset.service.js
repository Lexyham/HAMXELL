import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { users, passwordResets } from '../../database/schema.js';
import { AppError } from '../../core/errors.js';
import { sha256, randomToken } from '../../core/crypto.js';

const TTL_MS = 30 * 60_000;
const RESEND_GAP_MS = 60_000;
const MAX_FACTOR_FAILS = 5;
const INVALID = () => new AppError(400, 'RESET_INVALID', 'This reset link is invalid or has expired. Request a new one.');

export function createPasswordResetService({ db, config, auth, email, audit }) {
  const pending = new Set();
  const track = (p) => { pending.add(p); p.finally(() => pending.delete(p)); };

  return {
    drain: () => Promise.allSettled([...pending]),

    async request(rawEmail) {
      const address = rawEmail.toLowerCase();
      const [u] = await db.select().from(users).where(eq(users.email, address)).limit(1);
      if (!u) { randomToken(32); return; }
      if (u.role !== 'OWNER') return;
      const status = await email.providerStatus();
      if (!status.configured) { await audit({ actorUserId: u.id, action: 'auth.password_reset.unavailable', metadata: { reason: 'EMAIL_NOT_CONFIGURED' } }); return; }
      const [recent] = await db.select({ id: passwordResets.id }).from(passwordResets)
        .where(and(eq(passwordResets.userId, u.id), gt(passwordResets.createdAt, new Date(Date.now() - RESEND_GAP_MS)))).limit(1);
      if (recent) return;
      const token = randomToken(32);
      await db.transaction(async (tx) => {
        await tx.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, u.id), isNull(passwordResets.usedAt)));
        await tx.insert(passwordResets).values({ userId: u.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TTL_MS) });
      });
      await audit({ actorUserId: u.id, action: 'auth.password_reset.requested' });
      const link = `${config.PUBLIC_ORIGIN}/backdoor/#reset=${token}`;
      track(email.sendSystem({
        to: u.email, subject: 'Reset your HAMXELL password',
        text: `Someone asked to reset the password for the HAMXELL owner account.\n\nOpen this link within 30 minutes to choose a new password:\n${link}\n\nThe link works once. If you did not ask for this, ignore this email; your password has not changed.`,
      }).then((r) => audit({ actorUserId: u.id, action: r.sent ? 'auth.password_reset.email_sent' : 'auth.password_reset.email_failed', metadata: r.sent ? {} : { reason: r.reason } })).catch(() => {}));
    },

    async confirm({ token, newPassword, totp }) {
      const [row] = await db.select().from(passwordResets).where(and(eq(passwordResets.tokenHash, sha256(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date()))).limit(1);
      if (!row || row.failedAttempts >= MAX_FACTOR_FAILS) throw INVALID();
      const [u] = await db.select().from(users).where(eq(users.id, row.userId));
      if (!u) throw INVALID();
      if (newPassword.length < 12) throw new AppError(422, 'WEAK_PASSWORD', 'Password must be at least 12 characters');
      if (u.totpEnabled) {
        if (!totp) throw new AppError(401, 'TOTP_REQUIRED', 'Two-factor code or recovery code required');
        if (!(await auth.secondFactor(u, totp))) {
          const [after] = await db.update(passwordResets).set({ failedAttempts: sql`${passwordResets.failedAttempts} + 1` }).where(eq(passwordResets.id, row.id)).returning({ n: passwordResets.failedAttempts });
          if (after.n >= MAX_FACTOR_FAILS) await db.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, row.id));
          await audit({ actorUserId: u.id, action: 'auth.password_reset.factor_failed' });
          throw new AppError(401, 'TOTP_INVALID', 'Two-factor code incorrect');
        }
      }
      const passwordHash = await auth.hashPassword(newPassword);
      await db.transaction(async (tx) => {
        const used = await tx.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.id, row.id), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date()))).returning({ id: passwordResets.id });
        if (!used.length) throw INVALID();
        await tx.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, u.id), isNull(passwordResets.usedAt)));
        await tx.update(users).set({ passwordHash, failedLogins: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(users.id, u.id));
      });
      await auth.revokeOtherSessions(u.id, null);
      await audit({ actorUserId: u.id, action: 'auth.password_reset.completed' });
      track(email.sendSystem({ to: u.email, subject: 'Your HAMXELL password was changed', text: 'The password for the HAMXELL owner account was just changed using a reset link, and every signed-in session was ended. If this was not you, reset it again and check your email account security.' }).catch(() => {}));
    },
  };
}
