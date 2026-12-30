// Pure inbound-mail rules: signature checks, payload normalisation and classification. Node built-ins only.
import crypto from 'node:crypto';

export const INBOUND_PROVIDERS = Object.freeze(['MAILGUN', 'SIGNED_JSON']);
// Mailgun retries a failed route POST for about 8 hours; repeats inside the window are refused by the stored token.
const MAX_AGE_SECONDS = { MAILGUN: 9 * 3600, SIGNED_JSON: 300 };
const MAX_SKEW_SECONDS = 300;
const MAX_BODY = 50_000;
export const MAX_JSON_BYTES = 256 * 1024;

const hmacHex = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const same = (a, b) => { const A = Buffer.from(String(a)); const B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
const fresh = (provider, ts, now) => {
  if (!/^\d{1,12}$/.test(String(ts))) return false;
  const age = Math.floor(now / 1000) - Number(ts);
  return age <= MAX_AGE_SECONDS[provider] && age >= -MAX_SKEW_SECONDS;
};
// PostgreSQL text cannot hold NUL.
const clean = (v, max) => String(v ?? '').replaceAll('\u0000', '').slice(0, max);

export function parseAddress(value) {
  const s = String(value ?? '').trim();
  if (!s || s.length > 500 || /[\r\n]/.test(s)) return null;
  const angled = /<([^<>]*)>\s*$/.exec(s);
  const addr = (angled ? angled[1] : s).trim().toLowerCase();
  return /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(addr) && addr.length <= 254 ? addr : null;
}
export const messageIds = (value) => {
  const s = String(value ?? '').slice(0, 4000);
  const found = [...s.matchAll(/<([^<>\s]{1,300})>/g)].map((m) => m[1]);
  return found.length ? found.slice(-20) : s.split(/\s+/).filter((x) => x && x.length <= 300).slice(-20);
};

/** The sender's own words: everything before the quoted thread or signature. */
export function ownText(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('>') || /^On .{0,200}wrote:$/i.test(t) || /^-{2,}\s*(Original|Forwarded) Message/i.test(t) || /^_{10,}$/.test(t) || t === '--' || /^From:\s/i.test(t)) break;
    out.push(line);
  }
  return out.join('\n').trim();
}
const OPT_OUT = /^(please )?(unsubscribe|unsubscribe me|stop|stop emailing me|remove me|opt out|opt-out)( please)?[.!]*$/i;
// Deliberately narrow: an ordinary sentence containing "stop" must not suppress a lead.
export const isOptOut = ({ subject, text }) => OPT_OUT.test(ownText(text).split('\n')[0]?.trim() ?? '') || OPT_OUT.test(String(subject ?? '').replace(/^(\s*re:)+/i, '').trim());

export function isAutomated({ from, headers = {} }) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase().trim()]));
  if (h['auto-submitted'] && h['auto-submitted'] !== 'no') return true;
  if (['bulk', 'junk', 'auto_reply', 'list'].includes(h.precedence)) return true;
  if (h['x-autoreply'] || h['x-autorespond'] || h['x-failed-recipients']) return true;
  return /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)([+@-])/i.test(String(from ?? ''));
}

const refused = (status, code) => ({ ok: false, status, code });

function normalise(provider, replayKey, f) {
  const from = parseAddress(f.from);
  if (!from) return refused(406, 'INVALID_MESSAGE');
  const subject = clean(f.subject, 300);
  const text = clean(f.text, MAX_BODY);
  const messageId = messageIds(f.messageId)[0] ?? null;
  const headers = f.headers ?? {};
  return {
    ok: true,
    message: {
      provider, replayKey: sha256(replayKey), from, subject, text,
      // Without a Message-ID only the delivery event identifies a message: matching on text would drop real repeats.
      dedupeKey: sha256(messageId ? `id\n${from}\n${messageId}` : `event\n${provider}\n${replayKey}`),
      threadIds: [...new Set([...messageIds(f.inReplyTo), ...messageIds(f.references)])],
      automated: isAutomated({ from, headers }),
      optOut: isOptOut({ subject, text }),
    },
  };
}

/** Mailgun route POST (form fields). Its signature covers timestamp + token only, so the token is single-use. */
export function readMailgun(fields, signingKey, now = Date.now()) {
  const { timestamp, token, signature } = fields;
  if (typeof token !== 'string' || !token || token.length > 200 || typeof signature !== 'string') return refused(401, 'BAD_SIGNATURE');
  if (!same(hmacHex(signingKey, `${timestamp}${token}`), signature)) return refused(401, 'BAD_SIGNATURE');
  if (!fresh('MAILGUN', timestamp, now)) return refused(401, 'STALE_SIGNATURE');
  let headers = {};
  try { headers = Object.fromEntries(JSON.parse(fields['message-headers'] ?? '[]').filter((p) => Array.isArray(p) && p.length === 2)); } catch { return refused(406, 'INVALID_MESSAGE'); }
  const get = (name) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1];
  return normalise('MAILGUN', token, {
    from: fields.from, subject: fields.subject, text: fields['body-plain'] || fields['stripped-text'],
    messageId: fields['Message-Id'] ?? get('message-id'), inReplyTo: fields['In-Reply-To'] ?? get('in-reply-to'), references: fields.References ?? get('references'), headers,
  });
}

/** Our own JSON format for a mail worker or forwarder: HMAC-SHA256 over "<timestamp>.<raw body>". */
export function readSignedJson({ rawBody, timestamp, signature }, signingKey, now = Date.now()) {
  if (Buffer.byteLength(rawBody) > MAX_JSON_BYTES) return refused(413, 'PAYLOAD_TOO_LARGE');
  if (!signature || !same(hmacHex(signingKey, `${timestamp}.${rawBody}`), signature)) return refused(401, 'BAD_SIGNATURE');
  if (!fresh('SIGNED_JSON', timestamp, now)) return refused(401, 'STALE_SIGNATURE');
  let j;
  try { j = JSON.parse(rawBody); } catch { return refused(406, 'INVALID_MESSAGE'); }
  if (!j || typeof j !== 'object' || typeof j.eventId !== 'string' || !j.eventId || j.eventId.length > 200) return refused(406, 'INVALID_MESSAGE');
  return normalise('SIGNED_JSON', j.eventId, { ...j, headers: j.headers && typeof j.headers === 'object' ? j.headers : {} });
}

/** Only retry when the message certainly was not accepted; anything ambiguous is left for the owner. */
export function sendFailureKind(reason) {
  if (reason === 'HTTP_429' || reason === 'DNS_FAILED' || /^SMTP_4\d\d$/.test(reason ?? '')) return 'RETRY';
  if (reason === 'TIMEOUT' || reason === 'REQUEST_FAILED' || /^HTTP_5\d\d$/.test(reason ?? '')) return 'UNCERTAIN';
  return 'FAILED';
}
