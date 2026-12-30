import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import crypto from 'node:crypto';
import { boot, client, OWNER } from '../helpers.js';

const KEY = 'test-inbound-signing-key-000000';
let t; const sent = [];
beforeAll(async () => { t = await boot({}, { email: { fetchImpl: async (_u, init) => { sent.push(JSON.parse(init.body)); return new Response('{"id":"p1"}', { status: 200 }); } } }); });
afterAll(() => t.stop());
beforeEach(async () => { await t.reset(); sent.length = 0; vi.restoreAllMocks(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

async function scheduled() {
  const owner = client(t.app); await owner.login();
  await owner.put('/api/admin/settings/integrations/email', { provider: 'RESEND', fromEmail: 'me@hamxell.test', apiKey: 'test-key-123456' });
  await owner.put('/api/admin/settings/integrations/inbound-email', { provider: 'SIGNED_JSON', address: 'in@hamxell.test', signingKey: KEY });
  await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: 'ada@example.com', message: 'I need a build, please.', starredProjectIds: [] }) });
  const [lead] = (await (await owner.get('/api/admin/inquiries')).json()).data;
  const r = await owner.post(`/api/admin/inquiries/${lead.id}/follow-ups`, { subject: 'Hi', body: 'Still there?', sendAt: new Date().toISOString() });
  expect(r.status).toBe(201);
  return (await r.json()).data.id;
}
const state = async (id) => (await t.pool.query('select status, reason from follow_ups where id = $1', [id])).rows[0];
const stale = (kind) => t.pool.query("update background_jobs set status = 'RUNNING', locked_at = now() - interval '1 hour' where kind = $1", [kind]);

describe('follow-up recovery', () => {
  it('never resends a send interrupted part-way, and leaves long media jobs alone', async () => {
    const id = await scheduled();
    await t.pool.query("update follow_ups set status = 'SENDING', attempts = 1 where id = $1", [id]);
    await t.services.jobs.enqueue('media.video', { mediaId: crypto.randomUUID() }, { idempotencyKey: 'v1' });
    await stale('followups.send'); await stale('media.video');
    expect(await t.services.jobs.recoverInterrupted(['followups.send'])).toBe(1);
    expect((await t.pool.query("select status from background_jobs where kind = 'media.video'")).rows[0].status).toBe('RUNNING');
    await t.services.jobs.drain();
    expect(sent).toHaveLength(0);
    expect((await state(id)).status).toBe('UNCERTAIN');
  });

  it('sends once when the worker stopped before claiming the follow-up', async () => {
    const id = await scheduled();
    await stale('followups.send');
    await t.services.jobs.recoverInterrupted(['followups.send']);
    await t.services.jobs.drain();
    expect(sent).toHaveLength(1);
    expect((await state(id)).status).toBe('SENT');
  });

  it('does not requeue a follow-up job with a fresh lock', async () => {
    await scheduled();
    await t.pool.query("update background_jobs set status = 'RUNNING', locked_at = now() where kind = 'followups.send'");
    expect(await t.services.jobs.recoverInterrupted(['followups.send'])).toBe(0);
  });

  it('retries, not UNCERTAIN, when preparation fails before handoff', async () => {
    const id = await scheduled();
    vi.spyOn(t.services.email, 'sendSystem').mockRejectedValueOnce(new Error('settings unreadable'));
    await t.services.jobs.drain();
    expect(await state(id)).toEqual({ status: 'SCHEDULED', reason: 'PREPARATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('stays UNCERTAIN, with no retry, when the failure follows handoff', async () => {
    const id = await scheduled();
    vi.spyOn(t.services.email, 'sendSystem').mockImplementationOnce(async ({ onHandoff }) => { onHandoff(); throw new Error('lost'); });
    await t.services.jobs.drain();
    expect((await state(id)).status).toBe('UNCERTAIN');
    expect((await t.pool.query("select count(*)::int n from background_jobs where kind = 'followups.send' and status = 'QUEUED'")).rows[0].n).toBe(0);
  });
});

describe('webhook limits', () => {
  const hook = (body, headers) => t.app.request('/api/v1/webhooks/inbound-email', { method: 'POST', body, headers });
  it('refuses unsigned and oversized JSON and throttles rejection logs', async () => {
    await scheduled();
    expect((await hook('{}', { 'content-type': 'application/json' })).status).toBe(401);
    const signed = { 'content-type': 'application/json', 'x-hamxell-timestamp': '1', 'x-hamxell-signature': 'bad' };
    expect((await hook('x'.repeat(300 * 1024), signed)).status).toBe(413);
    for (let i = 0; i < 20; i++) expect((await hook('{}', signed)).status).toBe(401);
    expect((await t.pool.query("select count(*)::int n from audit_logs where action = 'inbound.rejected'")).rows[0].n).toBeLessThanOrEqual(10);
  });

  it('still accepts a Mailgun delivery with a 2 MB attachment', async () => {
    const owner = client(t.app); await owner.login();
    await owner.put('/api/admin/settings/integrations/inbound-email', { provider: 'MAILGUN', address: 'in@hamxell.test', signingKey: KEY });
    const form = new FormData(); const timestamp = String(Math.floor(Date.now() / 1000)); const token = 'tok1';
    for (const [k, v] of Object.entries({ timestamp, token, signature: crypto.createHmac('sha256', KEY).update(timestamp + token).digest('hex'), from: 'ada@example.com', subject: 'Re', 'body-plain': 'Hello' })) form.set(k, v);
    form.set('attachment-1', new Blob([new Uint8Array(2 * 1024 * 1024)]), 'a.bin');
    expect((await hook(form)).status).toBe(200);
  });
});
