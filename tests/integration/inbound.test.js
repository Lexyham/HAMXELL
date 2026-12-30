import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { boot, client, OWNER } from '../helpers.js';

const KEY = 'test-inbound-signing-key-000000';
let t; let sent;
beforeAll(async () => {
  sent = [];
  t = await boot({}, { email: { fetchImpl: async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ id: 'p1' }), { status: 200 }); } } });
  await t.services.auth.createOwner(OWNER.email, OWNER.password);
});
afterAll(() => t.stop());

const webhook = (payload, key = KEY) => {
  const body = JSON.stringify(payload); const ts = String(Math.floor(Date.now() / 1000));
  return t.app.request('/api/v1/webhooks/inbound-email', { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-hamxell-timestamp': ts, 'x-hamxell-signature': crypto.createHmac('sha256', key).update(`${ts}.${body}`).digest('hex') } });
};

describe('inbound email over HTTP', () => {
  it('is closed until configured and needs the owner for admin routes', async () => {
    expect((await webhook({ eventId: 'a', from: 'a@b.co' })).status).toBe(404);
    for (const url of ['/api/admin/inbound-email/unmatched', '/api/admin/suppressions', '/api/admin/settings/integrations/inbound-email']) expect((await t.app.request(url)).status).toBe(401);
  });

  it('configures, ingests once, matches, and schedules a follow-up', async () => {
    const owner = client(t.app); await owner.login();
    expect((await owner.put('/api/admin/settings/integrations/email', { provider: 'RESEND', fromEmail: 'me@hamxell.test', apiKey: 'test-key-123456' })).status).toBe(200);
    expect((await owner.put('/api/admin/settings/integrations/inbound-email', { provider: 'SIGNED_JSON', address: 'in@hamxell.test', signingKey: KEY })).status).toBe(200);
    expect((await (await owner.get('/api/admin/settings/integrations/inbound-email')).text())).not.toContain(KEY);
    expect((await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: 'ada@example.com', message: 'I need a build, please.', starredProjectIds: [] }) })).status).toBe(202);
    const [lead] = (await (await owner.get('/api/admin/inquiries')).json()).data;

    const due = await owner.post(`/api/admin/inquiries/${lead.id}/follow-ups`, { subject: 'Checking in', body: 'Still interested?', sendAt: new Date().toISOString() });
    expect(due.status).toBe(201);
    await t.services.jobs.drain();
    expect(sent).toHaveLength(1);
    expect(sent[0].reply_to).toBe('in@hamxell.test');

    const msg = { eventId: 'e1', from: 'ada@example.com', subject: 'Re', text: 'Yes', messageId: '<m1@x>' };
    expect((await (await webhook(msg)).json()).data.result).toBe('ACCEPTED');
    expect((await (await webhook(msg)).json()).data.result).toBe('DUPLICATE');
    expect((await webhook(msg, 'wrong-key-wrong-key-wrong-key')).status).toBe(401);
    const thread = (await (await owner.get(`/api/admin/inquiries/${lead.id}/thread`)).json()).data;
    expect(thread.inbound).toHaveLength(1);
    expect(thread.followUps[0].status).toBe('SENT');
  });
});
