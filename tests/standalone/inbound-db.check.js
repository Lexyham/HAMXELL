// Runs the inbound service against a real PostgreSQL that already has every migration applied. No npm packages needed.
// PGSOCKET=/tmp/pg/.s.PGSQL.5499 PGDATABASE=fresh node --test tests/standalone/inbound-db.check.js
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createPool } from './pg-mini.js';
import { createInboundService } from '../../server/src/modules/inbound/inbound.service.js';

const KEY = 'standalone-signing-key-0000000000';
let pool; let outbox; let audits; let result; let clock; let svc;
const cfg = { public: { provider: 'SIGNED_JSON', address: 'in@hamxell.test' }, secret: { signingKey: KEY } };
let config = cfg;
before(async () => { pool = await createPool({ path: process.env.PGSOCKET, database: process.env.PGDATABASE }); });
after(() => pool.end());
beforeEach(async () => {
  await pool.query('truncate contact_messages, inbound_emails, follow_ups, email_suppressions, background_jobs cascade');
  outbox = []; audits = []; result = { sent: true, reason: null, provider: 'RESEND', messageId: '<out-1@hamxell.test>' }; clock = 0; config = cfg;
  svc = createInboundService({ pool, audit: async (e) => audits.push(e), getConfig: async () => config, now: () => Date.now() + clock,
    email: { providerStatus: async () => ({ configured: true }), sendSystem: async (m) => { outbox.push(m); return result; } } });
});

const lead = async (email = 'ada@example.com', status = 'REPLIED') => (await pool.query('insert into contact_messages (name, email, message, status) values ($1, $2, $3, $4) returning id', ['Ada', email, 'private inquiry text', status])).rows[0].id;
const one = async (sql, p) => (await pool.query(sql, p)).rows[0];
const receive = (o = {}, key = KEY) => {
  const rawBody = JSON.stringify({ eventId: crypto.randomUUID(), from: 'ada@example.com', subject: 'Re: hello', text: 'secret reply words', ...o });
  const timestamp = String(Math.floor(Date.now() / 1000));
  return svc.receive({ rawBody, timestamp, signature: crypto.createHmac('sha256', key).update(`${timestamp}.${rawBody}`).digest('hex') });
};
const schedule = async (id, o = {}) => svc.schedule(id, { subject: 'Checking in', body: 'Still interested?', sendAt: new Date().toISOString(), ...o }, null);
const state = async (id) => one('select status, reason, attempts from follow_ups where id = $1', [id]);
const due = (id) => pool.query('update follow_ups set send_at = now() where id = $1', [id]);

test('rejects a bad signature and stores nothing; closed when unconfigured', async () => {
  assert.equal((await receive({}, 'z'.repeat(32))).status, 401);
  assert.equal((await one('select count(*)::int as n from inbound_emails')).n, 0);
  config = null; assert.equal((await receive()).status, 404);
});

test('matches by address, marks the lead unread, and never logs content', async () => {
  const id = await lead();
  assert.equal((await receive()).code, 'ACCEPTED');
  assert.deepEqual(await one('select inquiry_id, matched_by, kind from inbound_emails'), { inquiry_id: id, matched_by: 'ADDRESS', kind: 'REPLY' });
  assert.equal((await one('select status from contact_messages where id = $1', [id])).status, 'NEW');
  assert.doesNotMatch(JSON.stringify(audits), /secret reply words|ada@example/);
});

test('duplicate event id and duplicate Message-ID are ignored, also when concurrent', async () => {
  await lead();
  const same = { eventId: 'evt-1', messageId: '<m1@x>' };
  const out = await Promise.all([receive(same), receive(same), receive({ messageId: '<m1@x>' }), receive({ eventId: 'evt-1', messageId: '<other@x>' })]);
  assert.deepEqual(out.map((o) => o.code).sort(), ['ACCEPTED', 'DUPLICATE', 'DUPLICATE', 'DUPLICATE']);
  assert.equal((await one('select count(*)::int as n from inbound_emails')).n, 1);
});

test('unknown senders, and a known thread id from a different sender, stay unmatched', async () => {
  const id = await lead();
  await pool.query("insert into contact_replies (inquiry_id, subject, body, to_email, provider_message_id) values ($1, 's', 'b', 'ada@example.com', '<t1@x>')", [id]);
  await receive({ from: 'stranger@else.test' });
  await receive({ from: 'mallory@else.test', inReplyTo: '<t1@x>' });
  assert.equal((await svc.unmatched()).length, 2);
  await receive({ inReplyTo: '<t1@x>' });
  assert.equal((await svc.thread(id)).inbound[0].matchedBy, 'THREAD');
});

test('sends a due follow-up exactly once with Reply-To and an opt-out line', async () => {
  const id = await lead('ada@example.com', 'NEW');
  const f = await schedule(id);
  assert.equal((await one('select count(*)::int as n from background_jobs')).n, 1);
  await Promise.all([svc.deliver(f.id), svc.deliver(f.id)]);
  await svc.deliver(f.id);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].replyTo, 'in@hamxell.test');
  assert.match(outbox[0].text, /UNSUBSCRIBE/);
  assert.equal((await one('select count(*)::int as n from contact_replies')).n, 1);
  assert.equal((await one('select status from contact_messages where id = $1', [id])).status, 'REPLIED');
});

test('a concurrent second delivery does not disturb the outcome', async () => {
  const f = await schedule(await lead());
  await Promise.all([svc.deliver(f.id), svc.deliver(f.id)]);
  assert.equal((await state(f.id)).status, 'SENT');
});

test('a reply cancels the follow-up; an auto-reply does not', async () => {
  const id = await lead(); const f = await schedule(id);
  await receive({ headers: { 'Auto-Submitted': 'auto-replied' } });
  assert.equal((await state(f.id)).status, 'SCHEDULED');
  assert.equal((await one('select status from contact_messages where id = $1', [id])).status, 'REPLIED');
  await receive();
  assert.deepEqual(await state(f.id), { status: 'CANCELLED', reason: 'REPLY_RECEIVED', attempts: 0 });
  await svc.deliver(f.id); assert.equal(outbox.length, 0);
});

test('opt-out suppresses, cancels, blocks new scheduling, and can be lifted', async () => {
  const id = await lead(); const f = await schedule(id);
  await receive({ text: 'unsubscribe' });
  assert.equal((await state(f.id)).status, 'SUPPRESSED');
  await assert.rejects(schedule(id), { code: 'SUPPRESSED' });
  await svc.unsuppress('ADA@example.com', null);
  await schedule(id);
});

test('closing the lead, owner suppression and owner cancel all stop delivery', async () => {
  const a = await lead('a@x.test'); const fa = await schedule(a);
  await pool.query("update contact_messages set status = 'CLOSED' where id = $1", [a]);
  await svc.deliver(fa.id); assert.equal((await state(fa.id)).reason, 'INQUIRY_CLOSED');
  await assert.rejects(schedule(a), { code: 'INQUIRY_CLOSED' });
  const fb = await schedule(await lead('b@x.test')); await svc.suppress('B@x.test', null);
  assert.equal((await state(fb.id)).status, 'SUPPRESSED');
  const fc = await schedule(await lead('c@x.test')); await svc.cancel(fc.id, null);
  await assert.rejects(svc.cancel(fc.id, null), { code: 'NOT_SCHEDULED' });
  assert.equal(outbox.length, 0);
});

test('rate-limit failures retry with new jobs, then give up after three attempts', async () => {
  const f = await schedule(await lead()); result = { sent: false, reason: 'HTTP_429' };
  for (let i = 1; i <= 3; i++) {
    await due(f.id); await svc.deliver(f.id);
    assert.equal((await state(f.id)).status, i < 3 ? 'SCHEDULED' : 'FAILED');
  }
  assert.equal(outbox.length, 3);
  assert.equal((await one('select count(*)::int as n from background_jobs')).n, 3);
});

test('ambiguous and permanent failures are not resent; an interrupted send is flagged', async () => {
  const id = await lead();
  const a = await schedule(id); result = { sent: false, reason: 'TIMEOUT' }; await svc.deliver(a.id);
  const b = await schedule(id); result = { sent: false, reason: 'HTTP_401' }; await svc.deliver(b.id);
  const c = await schedule(id); await pool.query("update follow_ups set status = 'SENDING' where id = $1", [c.id]); await svc.deliver(c.id);
  assert.deepEqual([(await state(a.id)).status, (await state(b.id)).status, (await state(c.id)).status], ['UNCERTAIN', 'FAILED', 'UNCERTAIN']);
  assert.equal(outbox.length, 2);
});

test('scheduling limits: range, pending cap, unknown lead, missing inbound setup', async () => {
  const id = await lead();
  await assert.rejects(schedule(id, { sendAt: '2000-01-01T00:00:00Z' }), { code: 'VALIDATION_FAILED' });
  await assert.rejects(schedule(crypto.randomUUID()), { code: 'NOT_FOUND' });
  const later = { sendAt: new Date(Date.now() + 86_400_000).toISOString() };
  const out = await Promise.allSettled(Array.from({ length: 6 }, () => schedule(id, later)));
  assert.equal(out.filter((o) => o.status === 'fulfilled').length, 5);
  config = null; await assert.rejects(schedule(id), { code: 'INBOUND_NOT_CONFIGURED' });
});

test('deleting a lead removes its messages and follow-ups but keeps the opt-out', async () => {
  const id = await lead(); await schedule(id); await receive({ text: 'stop' });
  await pool.query('delete from contact_messages where id = $1', [id]);
  assert.deepEqual(await one('select (select count(*)::int from inbound_emails) as i, (select count(*)::int from follow_ups) as f, (select count(*)::int from email_suppressions) as s'), { i: 0, f: 0, s: 1 });
});
