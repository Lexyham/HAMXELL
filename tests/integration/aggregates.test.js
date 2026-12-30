import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';
import { rollupDays, scheduleRollup } from '../../server/src/modules/analytics/rollup.js';
import { reconcileReactionCounters, scheduleReactionReconciliation } from '../../server/src/modules/analytics/reactions.js';
import { purgeExpired } from '../../server/src/modules/jobs/retention.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });
const day = (n) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
const q = async (s, p) => (await t.pool.query(s, p)).rows;
const count = async (table) => (await q(`select count(*)::int n from ${table}`))[0].n;

async function seed(c) {
  const p = (await (await c.post('/api/admin/projects', projectBody({ name: 'Alpha', slug: 'alpha' }))).json()).data;
  const ev = (type, d, { country = null, projectId = p.id, metric = null, value = null, path = null } = {}) => q(
    `insert into analytics_events (type, project_id, session_hash, device, day, source, country, metric, metric_value, path, created_at) values ($1,$2,'h','mobile',$3,'search',$4,$5,$6,$7,$8)`,
    [type, projectId, d, country, metric, value, path, `${d}T12:00:00Z`]);
  for (const d of [day(3), day(3), day(1)]) await ev('PROJECT_VIEW', d, { country: 'DE' });
  await ev('STAR', day(1)); await ev('PROJECT_VIEW', day(0), { country: 'KE' });
  await ev('GATE_VIEW', day(2), { projectId: null });
  await q("insert into entity_reactions (target_type, target_id, reaction_type, session_hash, day) values ('PROJECT', $1, 'THUMBS_UP', 'reaction-session', $2)", [p.id, day(1)]);
  for (const value of [1000, 3000, 4800]) await ev('WEB_VITAL', day(2), { projectId: null, metric: 'LCP', value, path: '/lab' });
  return { p, ev };
}
const report = async (c) => (await (await c.get('/api/admin/analytics/report?preset=7d')).json()).data;

describe('country capture', () => {
  it('stores a valid header code only, and no IP address', async () => {
    const send = (headers) => t.app.request('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers }, body: JSON.stringify({ type: 'PAGE_VIEW', visitId: 'visit-12345678' }) });
    for (const h of [{ 'cf-ipcountry': 'ng' }, { 'cf-ipcountry': 'XX' }, { 'cf-ipcountry': 'T1' }, { 'cf-ipcountry': '203.0.113.9' }, {}]) expect((await send(h)).status).toBe(204);
    const rows = await q('select * from analytics_events order by id');
    expect(rows.map((r) => r.country)).toEqual(['NG', null, null, null, null]);
    expect(JSON.stringify(rows)).not.toContain('203.0.113');
  });
});

describe('nightly rollup', () => {
  it('gives the same report before and after, once only, leaving today raw', async () => {
    const c = client(t.app); await c.login(); await seed(c);
    const before = await report(c);
    expect(before.countries).toEqual({ DE: 3, KE: 1, unknown: 1 });
    expect(before.totals.reactions).toBe(1);
    expect(await rollupDays(t.db)).toBe(3);
    expect(await rollupDays(t.db)).toBe(0);
    expect(await q("select count from analytics_daily_aggregates where metric='reaction' and day=$1", [day(1)])).toEqual([{ count: 1 }]);
    expect((await q('select distinct day from analytics_daily_aggregates')).map((r) => r.day)).not.toContain(day(0));
    expect(await report(c)).toEqual(before);
  });
  it('reads closed days from aggregates and today from raw events', async () => {
    const c = client(t.app); await c.login(); await seed(c); const before = await report(c);
    await rollupDays(t.db);
    await q('delete from analytics_events where day < $1', [day(0)]);
    expect(await report(c)).toEqual(before);
    await q('delete from analytics_events');
    expect((await report(c)).countries).toEqual({ DE: 3, unknown: 1 });
  });
  it('rolls up before the retention purge, which keeps the totals', async () => {
    const c = client(t.app); await c.login(); const { p, ev } = await seed(c);
    await ev('PROJECT_VIEW', day(401), { country: 'FR' });
    const total = await count('analytics_events');
    expect((await purgeExpired(t.db)).analyticsEvents).toBe(1);
    expect(await count('analytics_events')).toBe(total - 1);
    expect(await q('select views from analytics_project_aggregates where day = $1 and project_id = $2', [day(401), p.id])).toEqual([{ views: 1 }]);
    await expect(purgeExpired(t.db)).resolves.toMatchObject({ analyticsEvents: 0 });
  });
  it('queues a catch-up run and one for 00:15 UTC, without duplicates', async () => {
    const now = new Date('2026-12-21T12:00:00Z');
    await scheduleRollup(t.services.jobs, now); await scheduleRollup(t.services.jobs, now);
    const rows = await q(`select run_at from background_jobs where kind = 'analytics.rollup' order by run_at`);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.run_at.toISOString())).toContain('2026-12-22T00:15:00.000Z');
  });
});

describe('reaction counter reconciliation', () => {
  it('rebuilds cached counters from the authoritative ledger for projects, journal posts and releases', async () => {
    const c = client(t.app); await c.login();
    const p = (await (await c.post('/api/admin/projects', projectBody())).json()).data;
    const j = (await t.pool.query("insert into journal_posts (slug, title, excerpt, body) values ('reaction-audit', 'Reaction audit', '', '') returning id")).rows[0];
    const rel = (await t.pool.query("insert into project_releases (project_id, version, released_at, title) values ($1, '1.0.0', now(), 'Initial') returning id", [p.id])).rows[0];
    const ledger = [
      ['PROJECT', p.id, 'THUMBS_UP', 'p-up'], ['PROJECT', p.id, 'FIRE', 'p-fire'],
      ['JOURNAL_POST', j.id, 'FIRE', 'j-fire'], ['PROJECT_RELEASE', rel.id, 'THUMBS_UP', 'r-up'], ['PROJECT_RELEASE', rel.id, 'THUMBS_UP', 'r-up-2'],
    ];
    for (const [type, id, reaction, session] of ledger) await t.pool.query('insert into entity_reactions (target_type, target_id, reaction_type, session_hash, day) values ($1,$2,$3,$4,$5)', [type, id, reaction, session, day(0)]);
    await t.pool.query('update projects set thumbs_up_count=99, fire_count=99 where id=$1', [p.id]);
    await t.pool.query('update journal_posts set thumbs_up_count=99, fire_count=99 where id=$1', [j.id]);
    await t.pool.query('update project_releases set thumbs_up_count=99, fire_count=99 where id=$1', [rel.id]);
    await reconcileReactionCounters(t.db);
    expect((await t.pool.query('select thumbs_up_count, fire_count from projects where id=$1', [p.id])).rows[0]).toEqual({ thumbs_up_count: 1, fire_count: 1 });
    expect((await t.pool.query('select thumbs_up_count, fire_count from journal_posts where id=$1', [j.id])).rows[0]).toEqual({ thumbs_up_count: 0, fire_count: 1 });
    expect((await t.pool.query('select thumbs_up_count, fire_count from project_releases where id=$1', [rel.id])).rows[0]).toEqual({ thumbs_up_count: 2, fire_count: 0 });
  });
  it('queues catch-up and next-day reconciliation without duplicate jobs', async () => {
    const now = new Date('2026-12-21T12:00:00Z');
    await scheduleReactionReconciliation(t.services.jobs, now); await scheduleReactionReconciliation(t.services.jobs, now);
    const rows = await t.pool.query("select run_at from background_jobs where kind = 'analytics.reactions.reconcile' order by run_at");
    expect(rows.rows).toHaveLength(2); expect(rows.rows.map((r) => r.run_at.toISOString())).toContain('2026-12-22T00:45:00.000Z');
  });
});
