// Inbound mail, follow-ups and suppression. Uses the pg pool directly so it can be exercised against PostgreSQL alone.
import { AppError, notFound, conflict } from '../../core/errors.js';
import { readMailgun, readSignedJson, sendFailureKind } from './inbound.core.js';

export const FOLLOW_UP_JOB = 'followups.send';
const MAX_SEND_ATTEMPTS = 3;
const MAX_PENDING_PER_INQUIRY = 5;
const MAX_AHEAD_MS = 366 * 86_400_000;
const OPT_OUT_FOOTER = '\n\n--\nTo stop follow-up emails, reply with the single word UNSUBSCRIBE.';

const iso = (d) => d?.toISOString() ?? null;
const followUpView = (r) => ({ id: r.id, inquiryId: r.inquiry_id, subject: r.subject, body: r.body, sendAt: iso(r.send_at), status: r.status, attempts: r.attempts, reason: r.reason, createdAt: iso(r.created_at) });
const inboundView = (r) => ({ id: r.id, inquiryId: r.inquiry_id, from: r.from_email, subject: r.subject, body: r.body, kind: r.kind, matchedBy: r.matched_by, receivedAt: iso(r.received_at) });

export function createInboundService({ pool, audit, email, getConfig, backoffMs = 10 * 60_000, now = () => Date.now() }) {
  const q = async (db, text, params = []) => (await db.query(text, params)).rows;
  const tx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const out = await fn(client);
      await client.query('commit');
      return out;
    } catch (e) { await client.query('rollback').catch(() => {}); throw e; }
    finally { client.release(); }
  };
  const event = (db, inquiryId, type, metadata = {}) => db.query('insert into inquiry_events (inquiry_id, type, metadata) values ($1, $2, $3)', [inquiryId, type, JSON.stringify(metadata)]);
  const enqueue = (db, followUpId, attempt, runAt) => db.query(
    'insert into background_jobs (kind, payload, idempotency_key, run_at, max_attempts) values ($1, $2, $3, $4, 3) on conflict (idempotency_key) do nothing',
    [FOLLOW_UP_JOB, JSON.stringify({ followUpId }), `followup:${followUpId}:${attempt}`, runAt]);
  // Serialises scheduling, opt-out and replies for one address.
  const lockAddress = (db, address) => db.query('select pg_advisory_xact_lock(hashtext($1))', [`followup:${address}`]);
  const cancelFor = async (db, address, status, reason) => {
    const rows = await q(db, `update follow_ups f set status = $2, reason = $3, updated_at = now() from contact_messages m
      where m.id = f.inquiry_id and lower(m.email) = $1 and f.status = 'SCHEDULED' returning f.id, f.inquiry_id`, [address, status, reason]);
    for (const r of rows) await event(db, r.inquiry_id, 'FOLLOW_UP_CANCELLED', { followUpId: r.id, reason });
    return rows.length;
  };

  async function match(db, m) {
    if (m.threadIds.length) {
      const [hit] = await q(db, `select c.id, lower(c.email) as email from contact_replies r join contact_messages c on c.id = r.inquiry_id
        where trim(both '<>' from r.provider_message_id) in (select jsonb_array_elements_text($1::jsonb)) order by r.created_at desc limit 1`, [JSON.stringify(m.threadIds)]);
      // A thread id alone is not proof of identity: another sender goes to the owner to review.
      if (hit) return hit.email === m.from ? { id: hit.id, by: 'THREAD' } : null;
    }
    const [hit] = await q(db, "select id from contact_messages where lower(email) = $1 order by (status = 'CLOSED'), created_at desc limit 1", [m.from]);
    return hit ? { id: hit.id, by: 'ADDRESS' } : null;
  }

  async function record(m) {
    return tx(async (db) => {
      await lockAddress(db, m.from);
      const [row] = await q(db, `insert into inbound_emails (provider, replay_key, dedupe_key, from_email, subject, body, kind)
        values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning id`,
      [m.provider, m.replayKey, m.dedupeKey, m.from, m.subject, m.text, m.optOut ? 'OPT_OUT' : m.automated ? 'AUTOMATED' : 'REPLY']);
      if (!row) return { duplicate: true };
      const hit = await match(db, m);
      if (hit) await db.query('update inbound_emails set inquiry_id = $2, matched_by = $3 where id = $1', [row.id, hit.id, hit.by]);
      if (hit) await event(db, hit.id, 'EMAIL_RECEIVED', { inboundId: row.id, matchedBy: hit.by, automated: m.automated });
      let cancelled = 0;
      if (m.optOut) {
        await db.query("insert into email_suppressions (email, reason) values ($1, 'OPT_OUT') on conflict (email) do nothing", [m.from]);
        cancelled = await cancelFor(db, m.from, 'SUPPRESSED', 'OPTED_OUT');
      } else if (!m.automated) {
        cancelled = await cancelFor(db, m.from, 'CANCELLED', 'REPLY_RECEIVED');
      }
      // A real reply makes the lead unread again; an out-of-office or bounce does not.
      if (hit && !m.automated && !m.optOut) {
        const [cur] = await q(db, 'select status from contact_messages where id = $1 for update', [hit.id]);
        if (cur.status !== 'NEW') {
          await db.query("update contact_messages set status = 'NEW', updated_at = now() where id = $1", [hit.id]);
          await event(db, hit.id, 'STATUS', { from: cur.status, to: 'NEW' });
        }
      }
      return { duplicate: false, id: row.id, inquiryId: hit?.id ?? null, optOut: m.optOut, automated: m.automated, cancelled };
    });
  }

  // At most a few audit rows per minute for bad deliveries, so an unsigned flood cannot fill the log.
  let rejectWindow = 0; let rejectCount = 0;
  const mayLogRejection = () => { const w = Math.floor(now() / 60_000); if (w !== rejectWindow) { rejectWindow = w; rejectCount = 0; } return ++rejectCount <= 10; };

  const svc = {
    async provider() { return (await getConfig())?.public.provider ?? null; },
    /** Returns { status, code } for the HTTP layer. Nothing from the message is echoed or logged. */
    async receive(request) {
      const cfg = await getConfig();
      if (!cfg) return { status: 404, code: 'NOT_FOUND' };
      const key = cfg.secret.signingKey;
      const r = cfg.public.provider === 'MAILGUN' ? readMailgun(request.fields ?? {}, key, now())
        : readSignedJson({ rawBody: request.rawBody ?? '', timestamp: request.timestamp, signature: request.signature }, key, now());
      if (!r.ok) { if (mayLogRejection()) await audit({ action: 'inbound.rejected', entityType: 'inbound_email', metadata: { code: r.code, provider: cfg.public.provider } }); return { status: r.status, code: r.code }; }
      const out = await record(r.message);
      if (!out.duplicate) await audit({ action: 'inbound.received', entityType: 'inbound_email', entityId: out.id, metadata: { provider: r.message.provider, matched: Boolean(out.inquiryId), optOut: out.optOut, automated: out.automated, followUpsCancelled: out.cancelled } });
      return { status: 200, code: out.duplicate ? 'DUPLICATE' : 'ACCEPTED' };
    },

    async schedule(inquiryId, { subject, body, sendAt }, actor) {
      const at = new Date(sendAt); const t = now();
      if (Number.isNaN(at.getTime()) || at.getTime() < t - 60_000 || at.getTime() > t + MAX_AHEAD_MS) throw new AppError(422, 'VALIDATION_FAILED', 'Choose a time between now and one year ahead', [{ path: 'sendAt', message: 'out of range' }]);
      // Without an inbound address a recipient could not opt out by replying.
      if (!(await getConfig())) throw new AppError(409, 'INBOUND_NOT_CONFIGURED', 'Set up inbound email before scheduling automatic follow-ups');
      if (!(await email.providerStatus()).configured) throw new AppError(409, 'EMAIL_NOT_CONFIGURED', 'Configure an email provider in Settings first');
      const row = await tx(async (db) => {
        const [inq] = await q(db, 'select lower(email) as email, status from contact_messages where id = $1', [inquiryId]);
        if (!inq) throw notFound('inquiry');
        await lockAddress(db, inq.email);
        if (inq.status === 'CLOSED') throw conflict('INQUIRY_CLOSED', 'Reopen the inquiry before scheduling a follow-up');
        if ((await q(db, 'select 1 from email_suppressions where email = $1', [inq.email])).length) throw conflict('SUPPRESSED', 'This address has opted out of follow-ups');
        const [{ n }] = await q(db, "select count(*)::int as n from follow_ups where inquiry_id = $1 and status in ('SCHEDULED','SENDING')", [inquiryId]);
        if (n >= MAX_PENDING_PER_INQUIRY) throw conflict('TOO_MANY_FOLLOW_UPS', `At most ${MAX_PENDING_PER_INQUIRY} follow-ups can be pending`);
        const [f] = await q(db, 'insert into follow_ups (inquiry_id, subject, body, send_at) values ($1, $2, $3, $4) returning *', [inquiryId, subject, body, at]);
        await enqueue(db, f.id, 0, at);
        await event(db, inquiryId, 'FOLLOW_UP_SCHEDULED', { followUpId: f.id, at: at.toISOString() });
        return f;
      });
      await audit({ actorUserId: actor, action: 'followup.schedule', entityType: 'inquiry', entityId: inquiryId, metadata: { followUpId: row.id } });
      return followUpView(row);
    },

    async cancel(followUpId, actor) {
      const [f] = await q(pool, "update follow_ups set status = 'CANCELLED', reason = 'BY_OWNER', updated_at = now() where id = $1 and status = 'SCHEDULED' returning *", [followUpId]);
      if (!f) {
        if (!(await q(pool, 'select 1 from follow_ups where id = $1', [followUpId])).length) throw notFound('follow-up');
        throw conflict('NOT_SCHEDULED', 'Only a scheduled follow-up can be cancelled');
      }
      await event(pool, f.inquiry_id, 'FOLLOW_UP_CANCELLED', { followUpId: f.id, reason: 'BY_OWNER' });
      await audit({ actorUserId: actor, action: 'followup.cancel', entityType: 'inquiry', entityId: f.inquiry_id, metadata: { followUpId: f.id } });
      return followUpView(f);
    },

    /** Job handler. Send failures are recorded here and never thrown, so the queue cannot send a message twice. */
    async deliver(followUpId) {
      const [f] = await q(pool, "update follow_ups set status = 'SENDING', attempts = attempts + 1, updated_at = now() where id = $1 and status = 'SCHEDULED' and send_at <= now() + interval '1 second' returning *", [followUpId]);
      if (!f) {
        // Still SENDING means an earlier run died part-way: the message may have left.
        await pool.query("update follow_ups set status = 'UNCERTAIN', reason = 'INTERRUPTED', updated_at = now() where id = $1 and status = 'SENDING'", [followUpId]);
        return;
      }
      const finish = async (status, reason) => {
        await pool.query('update follow_ups set status = $2, reason = $3, updated_at = now() where id = $1', [f.id, status, reason]);
        await event(pool, f.inquiry_id, `FOLLOW_UP_${status}`, { followUpId: f.id, reason });
        await audit({ action: `followup.${status.toLowerCase()}`, entityType: 'inquiry', entityId: f.inquiry_id, metadata: { followUpId: f.id, reason } });
      };
      const retry = async (reason) => {
        const retryAt = new Date(now() + backoffMs * 2 ** (f.attempts - 1));
        await tx(async (db) => {
          await db.query("update follow_ups set status = 'SCHEDULED', send_at = $2, reason = $3, updated_at = now() where id = $1", [f.id, retryAt, reason]);
          await enqueue(db, f.id, f.attempts, retryAt);
        });
      };
      let handedOff = false; let inq; let text; let sent;
      try {
        [inq] = await q(pool, 'select lower(email) as email, status from contact_messages where id = $1', [f.inquiry_id]);
        if (inq.status === 'CLOSED') return finish('CANCELLED', 'INQUIRY_CLOSED');
        if ((await q(pool, 'select 1 from email_suppressions where email = $1', [inq.email])).length) return finish('SUPPRESSED', 'OPTED_OUT');
        if ((await q(pool, "select 1 from inbound_emails where from_email = $1 and kind = 'REPLY' and received_at > $2", [inq.email, f.created_at])).length) return finish('CANCELLED', 'REPLY_RECEIVED');
        const cfg = await getConfig();
        if (!cfg) return finish('FAILED', 'INBOUND_NOT_CONFIGURED');
        text = `${f.body}${OPT_OUT_FOOTER}`;
        sent = await email.sendSystem({ onHandoff: () => { handedOff = true; }, to: inq.email, subject: f.subject, text, replyTo: cfg.public.address });
      } catch {
        // Before handoff nothing can have left, so it is safe to try again. After it, delivery is unknown.
        if (handedOff) return finish('UNCERTAIN', 'SEND_ERROR');
        if (f.attempts >= MAX_SEND_ATTEMPTS) return finish('FAILED', 'PREPARATION_FAILED');
        return retry('PREPARATION_FAILED');
      }
      if (sent.sent) {
        const [reply] = await q(pool, "insert into contact_replies (inquiry_id, subject, body, to_email, provider_used, provider_message_id, delivery_status) values ($1, $2, $3, $4, $5, $6, 'SENT') returning id",
          [f.inquiry_id, f.subject, text, inq.email, sent.provider ?? null, sent.messageId ?? null]);
        await pool.query("update contact_messages set status = case when status = 'CLOSED' then 'CLOSED' else 'REPLIED' end, replied_at = now(), updated_at = now() where id = $1", [f.inquiry_id]);
        await pool.query('update follow_ups set reply_id = $2 where id = $1', [f.id, reply.id]);
        return finish('SENT', null);
      }
      const kind = sendFailureKind(sent.reason);
      if (kind !== 'RETRY' || f.attempts >= MAX_SEND_ATTEMPTS) return finish(kind === 'UNCERTAIN' ? 'UNCERTAIN' : 'FAILED', sent.reason);
      await retry(sent.reason);
    },

    async thread(inquiryId) {
      const [inq] = await q(pool, 'select lower(email) as email from contact_messages where id = $1', [inquiryId]);
      if (!inq) throw notFound('inquiry');
      const inbound = await q(pool, 'select * from inbound_emails where inquiry_id = $1 order by received_at desc limit 100', [inquiryId]);
      const followUps = await q(pool, 'select * from follow_ups where inquiry_id = $1 order by created_at desc limit 100', [inquiryId]);
      const suppressed = (await q(pool, 'select 1 from email_suppressions where email = $1', [inq.email])).length > 0;
      return { inbound: inbound.map(inboundView), followUps: followUps.map(followUpView), suppressed };
    },
    async unmatched() { return (await q(pool, 'select * from inbound_emails where inquiry_id is null order by received_at desc limit 100')).map(inboundView); },
    async suppressions() { return (await q(pool, 'select email, reason, created_at from email_suppressions order by created_at desc limit 500')).map((r) => ({ email: r.email, reason: r.reason, createdAt: iso(r.created_at) })); },
    async suppress(address, actor) {
      const key = address.trim().toLowerCase();
      await tx(async (db) => {
        await lockAddress(db, key);
        await db.query("insert into email_suppressions (email, reason) values ($1, 'OWNER') on conflict (email) do nothing", [key]);
        await cancelFor(db, key, 'SUPPRESSED', 'BY_OWNER');
      });
      await audit({ actorUserId: actor, action: 'suppression.add', entityType: 'email_suppression' });
    },
    async unsuppress(address, actor) {
      const rows = await q(pool, 'delete from email_suppressions where email = $1 returning email', [address.trim().toLowerCase()]);
      if (!rows.length) throw notFound('suppression');
      await audit({ actorUserId: actor, action: 'suppression.remove', entityType: 'email_suppression' });
    },
  };
  return svc;
}
