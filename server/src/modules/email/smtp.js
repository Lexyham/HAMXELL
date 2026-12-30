import nodemailer from 'nodemailer';
import { resolveSafe, SsrfError } from '../../core/ssrf.js';

// TLS is mandatory: implicit on 465, otherwise STARTTLS must succeed before credentials are sent.
// The host is resolved once, must be public, and the connection is pinned to that address.
export async function sendSmtp(cfg, password, msg, { timeoutMs, resolve = resolveSafe, tls = {}, connectPort = undefined /* tests only */ }) {
  let transport; let timer;
  const run = async () => {
    const [addr] = await resolve(cfg.host);
    transport = nodemailer.createTransport({
      host: addr.address, port: connectPort ?? cfg.port, secure: cfg.port === 465, requireTLS: true,
      auth: { user: cfg.username, pass: password }, tls: { ...tls, servername: cfg.host },
      connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs,
      disableFileAccess: true, disableUrlAccess: true,
    });
    const info = await transport.sendMail({ from: { name: cfg.fromName ?? '', address: cfg.fromEmail }, to: { name: '', address: msg.to }, subject: msg.subject, text: msg.text, ...(msg.replyTo ? { replyTo: { name: '', address: msg.replyTo } } : {}) });
    return info.messageId ?? null;
  };
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeoutMs); });
  try { return await Promise.race([run(), deadline]); }
  finally { clearTimeout(timer); transport?.close(); }
}

// Only fixed text and the numeric reply code: server replies can echo credentials.
export function smtpFailure(e) {
  if (e?.code === 'ETIMEDOUT') return { reason: 'TIMEOUT', message: 'Provider timed out' };
  if (e instanceof SsrfError) return { reason: e.code, message: e.code === 'DNS_FAILED' ? 'Could not resolve the SMTP host' : 'SMTP host must be a public address' };
  if (Number.isInteger(e?.responseCode)) return { reason: `SMTP_${e.responseCode}`, message: `SMTP server returned ${e.responseCode}` };
  return { reason: 'REQUEST_FAILED', message: 'SMTP connection or TLS failed' };
}
