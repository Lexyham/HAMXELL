import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const lead = async (c, o = {}) => {
  const p = (await (await c.post('/api/admin/projects', projectBody())).json()).data;
  const pub = (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version })).json()).data;
  await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada', email: 'ada@example.com', message: 'Need an API like Atlas for logistics.', projectId: pub.id, starredProjectIds: [pub.id], ...o }) });
  return { pub, id: (await (await c.get('/api/admin/inquiries')).json()).data[0].id };
};

describe('CRM inquiry management (§11)', () => {
  it('opens the full thread: starred projects resolved, event history starts at SUBMITTED', async () => {
    const c = await admin(); const { id, pub } = await lead(c);
    const d = (await (await c.get(`/api/admin/inquiries/${id}`)).json()).data;
    expect(d.starredProjects).toEqual([expect.objectContaining({ id: pub.id, name: 'Atlas', slug: 'atlas' })]);
    expect(d.events.map((e) => e.type)).toEqual(['SUBMITTED']); expect(d.notes).toEqual([]);
  });
  it('records status changes, internal notes, reply tracking and follow-ups in history (newest first)', async () => {
    const c = await admin(); const { id } = await lead(c);
    await c.patch(`/api/admin/inquiries/${id}`, { status: 'IN_DISCUSSION' });
    expect((await c.post(`/api/admin/inquiries/${id}/notes`, { body: 'Called, wants a quote.' })).status).toBe(201);
    expect((await c.post(`/api/admin/inquiries/${id}/notes`, { body: '   ' })).status).toBe(422);
    const rep = (await (await c.post(`/api/admin/inquiries/${id}/replied`, { channel: 'phone' })).json()).data; expect(rep.status).toBe('REPLIED'); expect(rep.repliedAt).toBeTruthy();
    const when = new Date(Date.now() + 86400_000).toISOString();
    expect((await (await c.patch(`/api/admin/inquiries/${id}`, { followUpAt: when })).json()).data.followUpAt).toBe(when);
    expect((await c.patch(`/api/admin/inquiries/${id}`, { followUpAt: 'not-a-date' })).status).toBe(422);
    const d = (await (await c.get(`/api/admin/inquiries/${id}`)).json()).data;
    expect(d.events.map((e) => e.type)).toEqual(['FOLLOW_UP', 'REPLIED', 'NOTE', 'STATUS', 'SUBMITTED']);
    expect(d.events.find((e) => e.type === 'STATUS').metadata).toEqual({ from: 'NEW', to: 'IN_DISCUSSION' });
    expect(d.notes[0].body).toBe('Called, wants a quote.');
  });
  it('a closed lead stays closed when marked replied', async () => {
    const c = await admin(); const { id } = await lead(c); await c.patch(`/api/admin/inquiries/${id}`, { status: 'CLOSED' });
    expect((await (await c.post(`/api/admin/inquiries/${id}/replied`, {})).json()).data.status).toBe('CLOSED');
  });
  it('searches by name/email/message/project and filters by status and project', async () => {
    const c = await admin(); const { id, pub } = await lead(c);
    await t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Bob', email: 'bob@corp.io', message: 'General question about hiring you.' }) });
    const q = async (s) => (await (await c.get(`/api/admin/inquiries?${s}`)).json()).data;
    expect((await q('q=logistics')).map((x) => x.name)).toEqual(['Ada']); expect((await q('q=corp.io')).map((x) => x.name)).toEqual(['Bob']);
    expect((await q('q=Atlas')).map((x) => x.name)).toEqual(['Ada']); expect(await q('q=%25')).toHaveLength(0);
    expect(await q(`projectId=${pub.id}`)).toHaveLength(1); expect(await q('status=NEW')).toHaveLength(2);
    await c.patch(`/api/admin/inquiries/${id}`, { status: 'CLOSED' }); expect(await q('status=CLOSED')).toHaveLength(1);
  });
  it('due follow-ups are surfaced (and counted on the dashboard) until the lead is closed', async () => {
    const c = await admin(); const { id } = await lead(c);
    await t.pool.query("update contact_messages set follow_up_at = now() - interval '1 hour'");
    expect((await (await c.get('/api/admin/inquiries?followUp=due')).json()).data).toHaveLength(1);
    expect((await (await c.get('/api/admin/dashboard')).json()).data.followUpsDue).toBe(1);
    await c.patch(`/api/admin/inquiries/${id}`, { status: 'CLOSED' });
    expect((await (await c.get('/api/admin/dashboard')).json()).data.followUpsDue).toBe(0);
  });
  it('converts a lead into a DRAFT project exactly once, never public', async () => {
    const c = await admin(); const { id } = await lead(c);
    const r = await c.post(`/api/admin/inquiries/${id}/convert`); expect(r.status).toBe(201);
    const { projectId, slug } = (await r.json()).data;
    const p = (await (await c.get(`/api/admin/projects/${projectId}`)).json()).data; expect(p).toMatchObject({ publicationStatus: 'DRAFT', lifecycleStatus: 'IN_DEVELOPMENT' });
    expect((await t.app.request(`/api/v1/projects/${slug}`)).status).toBe(404);
    expect((await c.post(`/api/admin/inquiries/${id}/convert`)).status).toBe(409);
    expect((await (await c.get(`/api/admin/inquiries/${id}`)).json()).data.events[0].type).toBe('CONVERTED');
  });
  it('requires authentication for every CRM route and rejects unknown ids cleanly', async () => {
    for (const [m, u] of [['GET', '/api/admin/inquiries/x'], ['POST', '/api/admin/inquiries/x/notes'], ['POST', '/api/admin/inquiries/x/convert']]) expect((await t.app.request(u, { method: m })).status).toBe(401);
    const c = await admin(); expect((await c.get(`/api/admin/inquiries/${crypto.randomUUID()}`)).status).toBe(404);
  });
});
