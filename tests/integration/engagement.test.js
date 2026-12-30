import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, png } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const json = (r) => r.json();
const mk = async (c, o = {}, status = 'PUBLISHED') => {
  const p = (await json(await c.post('/api/admin/projects', projectBody(o)))).data;
  return status === 'DRAFT' ? p : (await json(await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: status, expectedVersion: p.version }))).data;
};
const pub = (url, body, headers = {}) => t.app.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome/120', ...headers }, body: JSON.stringify(body) });
const VISIT = 'visit-aaaa-1111'; const VISIT2 = 'visit-bbbb-2222';
const ann = (o = {}) => ({ caption: 'Worth checking out', destinationUrl: '/projects', isActive: true, ...o });

describe('rotating announcements (§7.2)', () => {
  it('serves only active, scheduled, non-deleted items in priority then rotation order', async () => {
    const c = await admin(); const day = 86400_000;
    const make = async (o) => (await json(await c.post('/api/admin/announcements', ann(o)))).data;
    await make({ caption: 'low', priority: 1 }); await make({ caption: 'high', priority: 9 });
    await make({ caption: 'second-in-tier', priority: 5, rotationOrder: 2 }); await make({ caption: 'first-in-tier', priority: 5, rotationOrder: 1 });
    await make({ caption: 'inactive', isActive: false });
    await make({ caption: 'future', startsAt: new Date(Date.now() + day).toISOString() });
    await make({ caption: 'expired', startsAt: new Date(Date.now() - 2 * day).toISOString(), expiresAt: new Date(Date.now() - day).toISOString() });
    const gone = await make({ caption: 'deleted' }); await c.del(`/api/admin/announcements/${gone.id}`);
    const list = (await json(await t.app.request('/api/v1/announcements'))).data;
    expect(list.map((a) => a.caption)).toEqual(['high', 'first-in-tier', 'second-in-tier', 'low']);
  });

  it('validates destinations: exactly one of project or URL, safe URLs only, real published project', async () => {
    const c = await admin(); const draft = await mk(c, {}, 'DRAFT'); const live = await mk(c, { name: 'Live', slug: 'live' });
    for (const bad of [ann({ destinationUrl: 'javascript:alert(1)' }), ann({ destinationUrl: '//evil.test' }), ann({ destinationUrl: 'http://insecure.test' }), ann({ destinationUrl: null }),
      ann({ projectId: live.id }), ann({ destinationUrl: null, projectId: draft.id }), ann({ displaySeconds: 1 }), ann({ startsAt: '2026-12-02T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z' }), ann({ caption: '' })]) {
      expect((await c.post('/api/admin/announcements', bad)).status, JSON.stringify(bad)).toBe(422);
    }
    expect((await c.post('/api/admin/announcements', ann({ destinationUrl: null, projectId: live.id }))).status).toBe(201);
    expect((await c.post('/api/admin/announcements', ann({ destinationUrl: 'https://example.com/x' }))).status).toBe(201);
  });

  it('routes restricted destinations through the gate and never leaks their description or thumbnail', async () => {
    const c = await admin(); const r = await mk(c, { name: 'Secret Tool', slug: 'secret-tool' }, 'RESTRICTED');
    const m = (await json(await c.post('/api/admin/media?alt=x', await png(), { raw: true, headers: { 'content-type': 'image/png' } }))).data;
    await c.post('/api/admin/announcements', ann({ caption: 'Did you know?', description: 'Secret Tool does things', thumbnailMediaId: m.id, destinationUrl: null, projectId: r.id }));
    const item = (await json(await t.app.request('/api/v1/announcements'))).data[0];
    expect(item).toMatchObject({ isRestricted: true, href: '/restricted?next=%2Fprojects%2Fsecret-tool', description: '', thumbnailUrl: null });
    expect(JSON.stringify(item)).not.toMatch(/Secret Tool/);
  });

  it('drops an item the moment its project stops being showable', async () => {
    const c = await admin(); const p = await mk(c);
    await c.post('/api/admin/announcements', ann({ destinationUrl: null, projectId: p.id }));
    expect((await json(await t.app.request('/api/v1/announcements'))).data).toHaveLength(1);
    await c.post(`/api/admin/projects/${p.id}/archive`, { expectedVersion: p.version });
    expect((await json(await t.app.request('/api/v1/announcements'))).data).toHaveLength(0);
  });

  it('records anonymous impressions and clicks and reports click-through rate to the admin', async () => {
    const c = await admin(); const a = (await json(await c.post('/api/admin/announcements', ann()))).data;
    for (let i = 0; i < 4; i++) expect((await pub(`/api/v1/announcements/${a.id}/impression`, { visitId: i % 2 ? VISIT : VISIT2 })).status).toBe(204);
    await pub(`/api/v1/announcements/${a.id}/click`, { visitId: VISIT });
    const row = (await json(await c.get('/api/admin/announcements'))).data[0];
    expect(row).toMatchObject({ impressions: 4, clicks: 1, clickThroughRate: 25 });
    const raw = await t.pool.query('select * from announcement_impressions'); expect(JSON.stringify(raw.rows)).not.toMatch(/visit-/);
    expect((await pub(`/api/v1/announcements/${a.id}/impression`, { visitId: 'x' })).status).toBe(422);
    expect((await pub('/api/v1/announcements/00000000-0000-4000-8000-000000000000/impression', { visitId: VISIT })).status).toBe(204);
    expect((await pub('/api/v1/announcements/nope/impression', { visitId: VISIT })).status).toBe(404);
  });

  it('captures announcement revisions and restores with optimistic locking', async () => {
    const c = await admin();
    const a = (await json(await c.post('/api/admin/announcements', ann({ caption: 'Original caption' })))).data;
    expect(a.revision).toBe(1);
    await c.patch(`/api/admin/announcements/${a.id}`, { caption: 'Edited caption', expectedRevision: 1 });
    const history = (await json(await c.get(`/api/admin/announcements/${a.id}/revisions`))).data;
    expect(history.map((r) => r.revision)).toEqual([2, 1]);
    expect(history[1].snapshot.caption).toBe('Original caption');
    const restored = (await json(await c.post(`/api/admin/announcements/${a.id}/revisions/${history[1].id}/restore`, { expectedRevision: 2 }))).data;
    expect(restored).toMatchObject({ caption: 'Original caption', revision: 3 });
    expect((await c.post(`/api/admin/announcements/${a.id}/revisions/${history[1].id}/restore`, { expectedRevision: 2 })).status).toBe(409);
  });

  it('uses optimistic locking and requires admin', async () => {
    const c = await admin(); const a = (await json(await c.post('/api/admin/announcements', ann()))).data;
    const ok = await c.patch(`/api/admin/announcements/${a.id}`, { isActive: false, expectedRevision: 1 }); expect(ok.status).toBe(200);
    expect((await c.patch(`/api/admin/announcements/${a.id}`, { priority: 3, expectedRevision: 1 })).status).toBe(409);
    expect((await c.patch(`/api/admin/announcements/${a.id}`, { projectId: null, destinationUrl: null, expectedRevision: 2 })).status).toBe(422);
    const anon = client(t.app); expect((await anon.get('/api/admin/announcements')).status).toBe(401);
    expect((await json(await t.app.request('/api/v1/announcements'))).data).toHaveLength(0);
  });
});

describe('official notifications (§7.3)', () => {
  const note = (o = {}) => ({ title: 'Maintenance tonight', severity: 'WARNING', display: 'BANNER', isActive: true, ...o });
  it('publishes active notices only, honours pause, schedule and expiry, and gives every notice its own id', async () => {
    const c = await admin(); const day = 86400_000;
    const a = (await json(await c.post('/api/admin/notifications', note()))).data;
    await c.post('/api/admin/notifications', note({ title: 'paused', isPaused: true }));
    await c.post('/api/admin/notifications', note({ title: 'later', startsAt: new Date(Date.now() + day).toISOString() }));
    await c.post('/api/admin/notifications', note({ title: 'old', startsAt: new Date(Date.now() - 2 * day).toISOString(), expiresAt: new Date(Date.now() - day).toISOString() }));
    let list = (await json(await t.app.request('/api/v1/notifications'))).data; expect(list.map((n) => n.title)).toEqual(['Maintenance tonight']);
    const b = (await json(await c.post('/api/admin/notifications', note({ title: 'Newer notice', display: 'BELL' })))).data;
    list = (await json(await t.app.request('/api/v1/notifications'))).data;
    expect(list.map((n) => n.id)).toEqual([b.id, a.id]); expect(new Set(list.map((n) => n.id)).size).toBe(2);
    await c.patch(`/api/admin/notifications/${a.id}`, { isPaused: true, expectedRevision: 1 });
    expect((await json(await t.app.request('/api/v1/notifications'))).data.map((n) => n.id)).toEqual([b.id]);
  });
  it('validates severity, display, destination and dates', async () => {
    const c = await admin();
    for (const bad of [note({ severity: 'LOUD' }), note({ display: 'POPUP' }), note({ destinationUrl: 'javascript:x' }), note({ title: '' }), note({ startsAt: '2026-12-02T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z' }), { ...note(), extra: 1 }]) expect((await c.post('/api/admin/notifications', bad)).status).toBe(422);
  });
  it('captures notification revisions and restores content without changing lifecycle rules', async () => {
    const c = await admin();
    const n = (await json(await c.post('/api/admin/notifications', note({ title: 'Original notice', isActive: false })))).data;
    await c.patch(`/api/admin/notifications/${n.id}`, { title: 'Edited notice', isActive: true, isPaused: true, expectedRevision: 1 });
    const history = (await json(await c.get(`/api/admin/notifications/${n.id}/revisions`))).data;
    expect(history.map((r) => r.revision)).toEqual([2, 1]);
    const restored = (await json(await c.post(`/api/admin/notifications/${n.id}/revisions/${history[1].id}/restore`, { expectedRevision: 2 }))).data;
    expect(restored).toMatchObject({ title: 'Original notice', isActive: false, revision: 3 });
    expect((await json(await t.app.request('/api/v1/notifications'))).data).toHaveLength(0);
  });

  it('soft-deletes and uses revision checks', async () => {
    const c = await admin(); const n = (await json(await c.post('/api/admin/notifications', note()))).data;
    expect((await c.patch(`/api/admin/notifications/${n.id}`, { title: 'x', expectedRevision: 9 })).status).toBe(409);
    expect((await c.del(`/api/admin/notifications/${n.id}`)).status).toBe(204);
    expect((await json(await t.app.request('/api/v1/notifications'))).data).toHaveLength(0);
    expect((await c.del(`/api/admin/notifications/${n.id}`)).status).toBe(404);
  });
});

describe('reactions (HXC §2.3)', () => {
  const react = (targetId, reactionType, visitId = VISIT, targetType = 'PROJECT') => pub('/api/v1/reactions', { targetType, targetId, reactionType, visitId });
  it('toggles one thumbs-up and one fire per session per item and keeps counters on the target', async () => {
    const c = await admin(); const p = await mk(c);
    let r = (await json(await react(p.id, 'THUMBS_UP'))).data; expect(r).toMatchObject({ active: true, counts: { thumbsUp: 1, fire: 0 } });
    r = (await json(await react(p.id, 'FIRE'))).data; expect(r.counts).toEqual({ thumbsUp: 1, fire: 1 });
    r = (await json(await react(p.id, 'THUMBS_UP', VISIT2))).data; expect(r.counts.thumbsUp).toBe(2);
    r = (await json(await react(p.id, 'THUMBS_UP'))).data; expect(r).toMatchObject({ active: false, counts: { thumbsUp: 1, fire: 1 } });
    const state = (await json(await t.app.request(`/api/v1/reactions?targetType=PROJECT&targetId=${p.id}&visitId=${VISIT}`, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/120' } }))).data;
    expect(state).toMatchObject({ counts: { thumbsUp: 1, fire: 1 }, mine: { THUMBS_UP: false, FIRE: true } });
    expect((await json(await t.app.request('/api/v1/projects/atlas'))).data.project.reactions).toEqual({ thumbsUp: 1, fire: 1 });
  });
  it('works on journal posts and release entries, and refuses hidden or unknown targets', async () => {
    const c = await admin(); const p = await mk(c); const draft = await mk(c, { name: 'D', slug: 'dd' }, 'DRAFT');
    const rel = (await json(await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.0.0', releasedAt: '2026-11-01T10:00:00Z', title: 'R', visibility: 'PUBLIC_CHANGELOG' }))).data;
    const priv = (await json(await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.1.0', releasedAt: '2026-11-02T10:00:00Z', title: 'P', visibility: 'PRIVATE' }))).data;
    expect((await react(rel.id, 'FIRE', VISIT, 'PROJECT_RELEASE')).status).toBe(200);
    expect((await react(priv.id, 'FIRE', VISIT, 'PROJECT_RELEASE')).status).toBe(404);
    expect((await react(draft.id, 'FIRE')).status).toBe(404);
    expect((await react('00000000-0000-4000-8000-000000000000', 'FIRE')).status).toBe(404);
    expect((await react(p.id, 'LOVE')).status).toBe(422);
    expect((await react(p.id, 'FIRE', VISIT, 'USER')).status).toBe(422);
  });
  it('restricted projects accept reactions only with a valid grant', async () => {
    const c = await admin(); const r = await mk(c, { name: 'R', slug: 'rr' }, 'RESTRICTED');
    expect((await react(r.id, 'FIRE')).status).toBe(404);
    const access = await t.app.request('/api/v1/restricted/access', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, body: JSON.stringify({ responsibility: true, risksRead: true, ageDeclaration: true }) });
    const cookie = access.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(cookie).toMatch(/^hxc_restricted_grant=/);
    expect((await pub('/api/v1/reactions', { targetType: 'PROJECT', targetId: r.id, reactionType: 'FIRE', visitId: VISIT }, { cookie })).status).toBe(200);
  });
  it('rate-limits toggles at 30 per minute', async () => {
    const c = await admin(); const p = await mk(c); let last = 200;
    for (let i = 0; i < 32; i++) last = (await react(p.id, 'FIRE')).status;
    expect(last).toBe(429);
  });
});
