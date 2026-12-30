import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { boot, client, OWNER } from '../helpers.js';
import { sendSmtp, smtpFailure } from '../../server/src/modules/email/smtp.js';

const PASSWORD = 'smtp_SECRET_pw_123456';
const ACCOUNT = 'a'.repeat(32);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hxc-smtp-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=mail.stub.test', '-addext', 'subjectAltName=DNS:mail.stub.test', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`], { stdio: 'ignore' });
const key = fs.readFileSync(`${dir}/k.pem`); const cert = fs.readFileSync(`${dir}/c.pem`);

let log = []; let authReply = '235 ok';
// mode: 'tls' is already encrypted, 'starttls' upgrades on request, 'plain' refuses to.
const session = (sock, mode, greet = true) => {
  let data = false; let buf = '';
  const onData = (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2); log.push(line);
      if (data) { if (line === '.') { data = false; sock.write('250 queued\r\n'); } continue; }
      if (/^EHLO/i.test(line)) sock.write(mode === 'tls' ? '250-stub\r\n250 AUTH PLAIN\r\n' : '250 stub\r\n');
      else if (/^STARTTLS/i.test(line)) {
        if (mode !== 'starttls') { sock.write('502 no\r\n'); continue; }
        sock.off('data', onData); sock.write('220 go\r\n');
        session(new tls.TLSSocket(sock, { isServer: true, key, cert }), 'tls', false); return;
      } else if (/^AUTH/i.test(line)) sock.write(`${authReply}\r\n`);
      else if (/^DATA/i.test(line)) { data = true; sock.write('354 go\r\n'); }
      else sock.write('250 ok\r\n');
    }
  };
  sock.on('error', () => {}); sock.on('data', onData);
  if (greet) sock.write('220 stub\r\n');
};
const secure = tls.createServer({ key, cert }, (s) => session(s, 'tls'));
const starttls = net.createServer((s) => session(s, 'starttls'));
const plain = net.createServer((s) => session(s, 'plain'));
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));

let securePort; let startPort; let plainPort; let t; let sent = []; let reply = { status: 200, body: {} };
const resolve = async () => [{ address: '127.0.0.1', family: 4 }];
const cfg = (port, o = {}) => ({ host: 'mail.stub.test', port, username: 'mailer', fromEmail: 'me@hamxell.test', fromName: 'Me', ...o });
const msg = { to: 'ada@example.test', subject: 'Hi', text: 'Hello' };

beforeAll(async () => {
  securePort = await listen(secure); startPort = await listen(starttls); plainPort = await listen(plain);
  t = await boot({}, { email: {
    fetchImpl: async (url, init) => { sent.push({ url, init }); return new Response(JSON.stringify(reply.body), { status: reply.status }); },
    smtp: { resolve, tls: { ca: cert }, connectPort: securePort },
  } });
});
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); log = []; sent = []; authReply = '235 ok'; });
afterAll(async () => { await t.stop(); secure.close(); starttls.close(); plain.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const opts = (o = {}) => ({ timeoutMs: 3000, resolve, tls: { ca: cert }, connectPort: securePort, ...o });

describe('SMTP transport', () => {
  it('sends over verified TLS with authentication', async () => {
    const id = await sendSmtp(cfg(465), PASSWORD, msg, opts());
    expect(id).toBeTruthy();
    expect(log).toContain('RCPT TO:<ada@example.test>');
    expect(log.some((l) => l.startsWith('AUTH PLAIN'))).toBe(true);
    expect(log).toContain('Subject: Hi');
  });
  it('upgrades with STARTTLS before authenticating', async () => {
    await sendSmtp(cfg(587), PASSWORD, msg, opts({ connectPort: startPort }));
    expect(log.findIndex((l) => l === 'STARTTLS')).toBeLessThan(log.findIndex((l) => l.startsWith('AUTH')));
    expect(log).toContain('Subject: Hi');
  });
  it('never sends the password when STARTTLS is not offered', async () => {
    await expect(sendSmtp(cfg(587), PASSWORD, msg, opts({ connectPort: plainPort }))).rejects.toThrow();
    expect(log.some((l) => l.startsWith('AUTH'))).toBe(false);
  });
  it('rejects an untrusted certificate or wrong host name', async () => {
    await expect(sendSmtp(cfg(465), PASSWORD, msg, opts({ tls: {} }))).rejects.toThrow();
    await expect(sendSmtp(cfg(465, { host: 'other.test' }), PASSWORD, msg, opts())).rejects.toThrow();
    expect(log.some((l) => l.startsWith('AUTH'))).toBe(false);
  });
  it('reports only the reply code, even if the server echoes the password', async () => {
    authReply = `535 bad password ${PASSWORD}`;
    const e = await sendSmtp(cfg(465), PASSWORD, msg, opts()).catch((x) => x);
    expect(smtpFailure(e)).toEqual({ reason: 'SMTP_535', message: 'SMTP server returned 535' });
  });
  it('blocks private hosts by default', async () => {
    const e = await sendSmtp(cfg(465, { host: '127.0.0.1' }), PASSWORD, msg, { timeoutMs: 3000 }).catch((x) => x);
    expect(smtpFailure(e).message).toBe('SMTP host must be a public address');
  });
});

describe('through the admin API', () => {
  const setup = async (body) => {
    const c = client(t.app); await c.login();
    const put = await c.put('/api/admin/settings/integrations/email', { fromEmail: 'me@hamxell.test', fromName: 'Me', ...body });
    expect(put.status).toBe(200);
    const id = (await t.pool.query(`insert into contact_messages (name, email, message) values ('Ada', 'ada@example.test', 'Hello there, I would like to talk.') returning id`)).rows[0].id;
    const send = async () => (await (await c.post(`/api/admin/inquiries/${id}/replies`, { subject: 'Hi', body: 'Hello' })).json()).data;
    const stored = async () => (await t.pool.query(`select value::text v from site_settings where key = 'integration.email'`)).rows[0].v;
    return { put: await put.json(), send, stored };
  };

  it('sends by SMTP, stores the password encrypted and never leaks it on failure', async () => {
    const { put, send, stored } = await setup({ provider: 'SMTP', host: 'mail.stub.test', port: 465, username: 'mailer', apiKey: PASSWORD });
    expect(put.data).toMatchObject({ provider: 'SMTP', host: 'mail.stub.test', port: 465, username: 'mailer' });
    expect(JSON.stringify(put) + await stored()).not.toContain('SECRET');
    expect(await send()).toMatchObject({ providerUsed: 'SMTP', deliveryStatus: 'SENT' });
    authReply = `535 bad password ${PASSWORD}`;
    const r = await send();
    expect(r).toMatchObject({ deliveryStatus: 'FAILED', errorReason: 'SMTP server returned 535' });
    const logs = (await t.pool.query('select metadata::text v from audit_logs')).rows.map((x) => x.v).join();
    expect(JSON.stringify(r) + logs).not.toContain('SECRET');
  });

  it('sends through Cloudflare and maps delivered, queued, bounced and refused', async () => {
    const { send, stored } = await setup({ provider: 'CLOUDFLARE', accountId: ACCOUNT, apiKey: 'cf_SECRET_token_123' });
    expect(await stored()).not.toContain('SECRET');
    const cases = [
      [200, { success: true, result: { delivered: ['ada@example.test'] } }, 'SENT', null],
      [200, { success: true, result: { queued: ['ada@example.test'] } }, 'QUEUED', null],
      [200, { success: true, result: { permanent_bounces: ['ada@example.test'] } }, 'FAILED', 'Recipient address bounced'],
      [200, { success: false, errors: [{ message: 'cf_SECRET_token_123' }] }, 'FAILED', 'Provider rejected the message'],
      [403, { errors: [{ message: 'cf_SECRET_token_123' }] }, 'FAILED', 'Provider returned HTTP 403'],
    ];
    for (const [status, body, deliveryStatus, errorReason] of cases) {
      reply = { status, body };
      const r = await send();
      expect(r).toMatchObject({ deliveryStatus, errorReason });
      expect(JSON.stringify(r)).not.toContain('SECRET');
    }
    expect(sent[0].url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/email/sending/send`);
    expect(sent[0].init.headers.authorization).toBe('Bearer cf_SECRET_token_123');
    expect(JSON.parse(sent[0].init.body)).toMatchObject({ from: { address: 'me@hamxell.test', name: 'Me' }, to: ['ada@example.test'] });
  });
});
