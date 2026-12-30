import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';
import { dashboardResponseSchema } from '../../shared/validation/admin.js';

let t; let c;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); c = client(t.app); await c.login(); });

const dashboard = async () => {
  const res = await c.get('/api/admin/dashboard'); expect(res.status).toBe(200);
  const { data } = await res.json(); dashboardResponseSchema.parse(data); return data;
};
const project = async (slug, extra = {}) => (await (await c.post('/api/admin/projects', projectBody({ name: slug, slug, ...extra }))).json()).data;
const day = 86400_000;
const at = (offset) => new Date(Date.now() + offset * day).toISOString();

describe('dashboard figures (HB-062a, d, e, f, h)', () => {
  it('reports zeros and empty lists for an empty database', async () => {
    const d = await dashboard();
    expect(d.projects.total).toBe(0);
    expect(d.releases).toMatchObject({ count: 0, recent: [] });
    expect(d.announcements).toEqual({ activeCount: 0, active: [] });
    expect(d.notifications).toEqual({ recent: [] });
  });
  it('counts projects and follows changes and deletions', async () => {
    const a = await project('aa', { lifecycleStatus: 'IN_DEVELOPMENT' });
    const b = await project('bb');
    await t.pool.query("update projects set publication_status = 'RESTRICTED' where id = $1", [b.id]);
    let d = await dashboard();
    expect([d.projects.total, d.projects.byPublication.RESTRICTED, d.projects.byLifecycle.IN_DEVELOPMENT]).toEqual([2, 1, 1]);
    await c.del(`/api/admin/projects/${a.id}`);
    d = await dashboard();
    expect([d.projects.total, d.projects.byLifecycle.IN_DEVELOPMENT]).toEqual([1, undefined]);
  });
  it('lists past releases newest first, counting only the last 30 days', async () => {
    const p = await project('rel');
    for (const [version, offset] of [['1.0', -60], ['1.1', -2], ['1.2', -1], ['2.0', 5]]) {
      expect((await c.post(`/api/admin/projects/${p.id}/releases`, { version, title: `v${version}`, releasedAt: at(offset) })).status).toBe(201);
    }
    const { releases } = await dashboard();
    expect(releases.count).toBe(2);
    expect(releases.recent.map((r) => r.version)).toEqual(['1.2', '1.1', '1.0']);
    await c.del(`/api/admin/projects/${p.id}`);
    expect((await dashboard()).releases).toMatchObject({ count: 0, recent: [] });
  });
  it('counts only announcements visitors can currently see', async () => {
    const hidden = await project('hidden');
    const add = (caption, extra) => t.pool.query(
      `insert into announcements (caption, is_active, project_id, destination_url, starts_at, expires_at) values ($1, $2, $3, $4, $5, $6)`,
      [caption, extra.on ?? true, extra.projectId ?? null, extra.projectId ? null : '/about', extra.starts ?? null, extra.expires ?? null]);
    await add('live', {}); await add('off', { on: false }); await add('later', { starts: at(2) }); await add('over', { expires: at(-1) }); await add('draft target', { projectId: hidden.id });
    const { announcements } = await dashboard();
    expect(announcements.activeCount).toBe(1);
    expect(announcements.active.map((a) => a.caption)).toEqual(['live']);
  });
  it('shows the five newest notifications with their real state', async () => {
    const add = (title, order, on, paused, starts = null, expires = null) => t.pool.query(
      'insert into notifications (title, is_active, is_paused, starts_at, expires_at, created_at) values ($1, $2, $3, $4, $5, $6)', [title, on, paused, starts, expires, at(-order)]);
    await add('live', 1, true, false); await add('paused', 2, true, true); await add('scheduled', 3, true, false, at(2)); await add('expired', 4, true, false, null, at(-1)); await add('off', 5, false, false); await add('sixth', 6, true, false);
    const { notifications } = await dashboard();
    expect(notifications.recent.map((n) => [n.title, n.state])).toEqual([['live', 'LIVE'], ['paused', 'PAUSED'], ['scheduled', 'SCHEDULED'], ['expired', 'EXPIRED'], ['off', 'OFF']]);
  });
  it('needs a live session', async () => {
    expect((await t.app.request('/api/admin/dashboard')).status).toBe(401);
    await t.pool.query("update sessions set expires_at = now() - interval '1 minute'");
    expect((await c.get('/api/admin/dashboard')).status).toBe(401);
  });
  it('returns a safe error with no figures when the database fails', async () => {
    const spy = vi.spyOn(t.services.analytics, 'publishingActivity').mockRejectedValue(new Error('relation "secret_table" does not exist'));
    const res = await c.get('/api/admin/dashboard');
    const body = await res.text(); spy.mockRestore();
    expect(res.status).toBe(500);
    expect(body).not.toContain('secret_table'); expect(body).not.toContain('"total"');
  });
});
