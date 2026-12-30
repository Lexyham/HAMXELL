import { and, eq, desc, sql } from 'drizzle-orm';
import { contactMessages, contactReplies, emailTemplates, inquiryEvents, projects } from '../../database/schema.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { sendSmtp, smtpFailure } from './smtp.js';

export const providerRequest = (provider, cfg, key, msg) => {
  const from = cfg.fromName ? `${cfg.fromName.replace(/[<>"\r\n]/g, '')} <${cfg.fromEmail}>` : cfg.fromEmail;
  const json = (url, headers, body) => ({ url, init: { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } });
  const rt = msg.replyTo;
  switch (provider) {
    case 'RESEND': return { ...json('https://api.resend.com/emails', { authorization: `Bearer ${key}` }, { from, to: [msg.to], subject: msg.subject, text: msg.text, ...(rt ? { reply_to: rt } : {}) }), id: (j) => j.id };
    case 'BREVO': return { ...json('https://api.brevo.com/v3/smtp/email', { 'api-key': key, accept: 'application/json' }, { sender: { email: cfg.fromEmail, name: cfg.fromName }, to: [{ email: msg.to }], subject: msg.subject, textContent: msg.text, ...(rt ? { replyTo: { email: rt } } : {}) }), id: (j) => j.messageId };
    case 'POSTMARK': return { ...json('https://api.postmarkapp.com/email', { 'x-postmark-server-token': key, accept: 'application/json' }, { From: from, To: msg.to, Subject: msg.subject, TextBody: msg.text, ...(rt ? { ReplyTo: rt } : {}) }), id: (j) => j.MessageID };
    case 'MAILGUN': {
      const form = new URLSearchParams({ from, to: msg.to, subject: msg.subject, text: msg.text, ...(rt ? { 'h:Reply-To': rt } : {}) });
      return { url: `https://api.mailgun.net/v3/${cfg.domain}/messages`, init: { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`api:${key}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }, id: (j) => j.id };
    }
    case 'CLOUDFLARE': return { ...json(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/email/sending/send`, { authorization: `Bearer ${key}` }, { from: cfg.fromName ? { address: cfg.fromEmail, name: cfg.fromName } : cfg.fromEmail, to: [msg.to], subject: msg.subject, text: msg.text, ...(rt ? { reply_to: rt } : {}) }),
      id: (j) => j.result?.message_id,
      // A 200 can still be a refusal, a bounce or a deferred send.
      outcome: (j) => (j.success !== true || j.result?.permanent_bounces?.length ? { status: 'FAILED', reason: j.success === true ? 'BOUNCED' : 'REJECTED', message: j.success === true ? 'Recipient address bounced' : 'Provider rejected the message' } : j.result?.queued?.length ? { status: 'QUEUED' } : { status: 'SENT' }) };
    default: throw new AppError(422, 'EMAIL_PROVIDER_UNSUPPORTED', 'Unsupported email provider');
  }
};

const replyView = (r) => ({ id: r.id, inquiryId: r.inquiryId, subject: r.subject, body: r.body, toEmail: r.toEmail, providerUsed: r.providerUsed, providerMessageId: r.providerMessageId, deliveryStatus: r.deliveryStatus, errorReason: r.errorReason, createdAt: r.createdAt.toISOString() });
const tplView = (t) => ({ id: t.id, name: t.name, subject: t.subject, body: t.body, revision: t.revision });

export function createEmailService({ db, cms, audit, fetchImpl = fetch, timeoutMs = 10_000, smtp = {} }) {
  // Manual replies answer to the inbound address too, so responses reach the inbox.
  const inboundAddress = async () => (await cms.secretGet('integration.inbound_email'))?.public.address;
  // Never throws for delivery problems; every message returned here is safe to store and show.
  const deliver = async (cfg, msg) => {
    const { provider } = cfg.public;
    try {
      if (provider === 'SMTP') return { status: 'SENT', messageId: await sendSmtp(cfg.public, cfg.secret.apiKey, msg, { timeoutMs, ...smtp }) };
      const req = providerRequest(provider, cfg.public, cfg.secret.apiKey, msg);
      const res = await fetchImpl(req.url, { ...req.init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return { status: 'FAILED', reason: `HTTP_${res.status}`, message: `Provider returned HTTP ${res.status}` };
      const outcome = /** @type {any} */ (req).outcome?.(payload) ?? { status: 'SENT' };
      return { ...outcome, messageId: outcome.status === 'FAILED' ? null : String(req.id(payload) ?? '') || null };
    } catch (e) {
      if (provider === 'SMTP') return { status: 'FAILED', ...smtpFailure(e) };
      return e?.name === 'TimeoutError' ? { status: 'FAILED', reason: 'TIMEOUT', message: 'Provider timed out' } : { status: 'FAILED', reason: 'REQUEST_FAILED', message: 'Provider request failed' };
    }
  };
  const render = (text, inquiry, projectName) => text
    .replaceAll('{{name}}', inquiry.name.replace(/[\r\n]/g, ' ')).replaceAll('{{project}}', (projectName ?? 'your project').replace(/[\r\n]/g, ' ')).replaceAll('{{email}}', inquiry.email);

  const svc = {
    async providerStatus() {
      const s = await cms.secretGet('integration.email');
      return s ? { configured: true, ...s.public } : { configured: false };
    },
    async configure({ provider, fromEmail, fromName, apiKey, domain, accountId, host, port, username }, actor) {
      const extra = { MAILGUN: { domain }, CLOUDFLARE: { accountId }, SMTP: { host, port, username } }[provider] ?? {};
      await cms.secretSet('integration.email', { public: { provider, fromEmail, fromName, ...extra }, secret: { apiKey } }, actor);
      return svc.providerStatus();
    },
    async send(inquiryId, { subject, body }, actor) {
      const [inq] = await db.select().from(contactMessages).where(eq(contactMessages.id, inquiryId)); if (!inq) throw notFound('inquiry');
      const cfg = await cms.secretGet('integration.email');
      if (!cfg) throw new AppError(409, 'EMAIL_NOT_CONFIGURED', 'Configure an email provider in Settings before sending replies');
      const [reply] = await db.insert(contactReplies).values({ inquiryId, subject, body, toEmail: inq.email, providerUsed: cfg.public.provider }).returning();
      const { status, messageId = null, message: errorReason = null } = await deliver(cfg, { to: inq.email, subject, text: body, replyTo: await inboundAddress() });
      const [done] = await db.update(contactReplies).set({ deliveryStatus: status, providerMessageId: messageId, errorReason }).where(eq(contactReplies.id, reply.id)).returning();
      await db.insert(inquiryEvents).values({ inquiryId, type: status === 'FAILED' ? 'EMAIL_FAILED' : 'EMAIL_SENT', metadata: { replyId: reply.id, provider: cfg.public.provider } });
      if (status !== 'FAILED') await db.update(contactMessages).set({ status: sql`case when ${contactMessages.status} = 'CLOSED' then 'CLOSED' else 'REPLIED' end`, repliedAt: new Date(), updatedAt: new Date() }).where(eq(contactMessages.id, inquiryId));
      await audit({ actorUserId: actor, action: 'inquiry.email', entityType: 'inquiry', entityId: inquiryId, metadata: { status, provider: cfg.public.provider } });
      return replyView(done);
    },
    async sendSystem({ to, subject, text, replyTo = undefined, onHandoff = undefined }) {
      const cfg = await cms.secretGet('integration.email');
      if (!cfg) return { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
      onHandoff?.();
      const r = await deliver(cfg, { to, subject, text, replyTo });
      return r.status === 'FAILED' ? { sent: false, reason: r.reason } : { sent: true, reason: null, provider: cfg.public.provider, messageId: r.messageId };
    },
    async replies(inquiryId) { return (await db.select().from(contactReplies).where(eq(contactReplies.inquiryId, inquiryId)).orderBy(desc(contactReplies.createdAt))).map(replyView); },

    async listTemplates() { return (await db.select().from(emailTemplates).orderBy(emailTemplates.name)).map(tplView); },
    async createTemplate(input) {
      try { const [t] = await db.insert(emailTemplates).values(input).returning(); return tplView(t); }
      catch (e) { if ((e?.code ?? e?.cause?.code) === '23505') throw conflict('NAME_TAKEN', 'A template with this name already exists'); throw e; }
    },
    async updateTemplate(id, { expectedRevision, ...patch }) {
      const [cur] = await db.select().from(emailTemplates).where(eq(emailTemplates.id, id)); if (!cur) throw notFound('template');
      const rows = await db.update(emailTemplates).set({ ...patch, revision: sql`${emailTemplates.revision} + 1`, updatedAt: new Date() }).where(and(eq(emailTemplates.id, id), eq(emailTemplates.revision, expectedRevision))).returning();
      if (!rows.length) throw conflict('REVISION_CONFLICT', 'Template was modified by someone else', { currentRevision: cur.revision });
      return tplView(rows[0]);
    },
    async deleteTemplate(id) { const rows = await db.delete(emailTemplates).where(eq(emailTemplates.id, id)).returning({ id: emailTemplates.id }); if (!rows.length) throw notFound('template'); },
    async renderTemplate(id, inquiryId) {
      const [t] = await db.select().from(emailTemplates).where(eq(emailTemplates.id, id)); if (!t) throw notFound('template');
      const [inq] = await db.select().from(contactMessages).where(eq(contactMessages.id, inquiryId)); if (!inq) throw notFound('inquiry');
      let projectName = inq.projectName;
      if (inq.convertedProjectId) { const [p] = await db.select({ n: projects.name }).from(projects).where(eq(projects.id, inq.convertedProjectId)); projectName = p?.n ?? projectName; }
      return { subject: render(t.subject, inq, projectName), body: render(t.body, inq, projectName) };
    },
  };
  return svc;
}
