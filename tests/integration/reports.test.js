import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, ORIGIN } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });
const json = (r) => r.json();
const day = (offset) => new Date(Date.now() - offset * 86400_000).toISOString().slice(0, 10);
const ev = (type, projectId, d, extra = {}) => t.pool.query(`insert into analytics_events (type, project_id, session_hash, device, day, source) values ($1, $2, $3, $4, $5, $6)`, [type, projectId, extra.hash ?? 'h1', extra.device ?? 'desktop', d, extra.source ?? null]);

async function seed(c) {
  const mk = async (o) => { const p = (await json(await c.post('/api/admin/projects', projectBody(o)))).data; return (await json(await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version }))).data; };
  const a = await mk({ name: 'Alpha', slug: 'alpha' }); const b = await mk({ name: 'Beta', slug: 'beta' });
  for (let i = 0; i < 4; i++) await ev('PROJECT_VIEW', a.id, day(1), { device: i < 3 ? 'mobile' : 'desktop', source: 'search' });
  await ev('PROJECT_VIEW', b.id, day(2), { source: 'social' }); await ev('STAR', a.id, day(1)); await ev('INQUIRY_OPEN', a.id, day(0)); await ev('PAGE_VIEW', null, day(0), { source: 'direct' });
  await ev('PROJECT_VIEW', a.id, day(9)); await ev('PROJECT_VIEW', a.id, day(9)); await ev('GATE_VIEW', null, day(1)); await ev('GATE_SWITCH', null, day(1)); await ev('GATE_COMPLETE', null, day(1)); await ev('GATE_RETURN', null, day(1));
  return { a, b };
}

describe('analytics report (§12.3)', () => {
  it('summarises a range by totals, device, source, top projects and a gap-free daily series, excluding gate events', async () => {
    const c = client(t.app); await c.login(); const { a } = await seed(c);
    const r = (await json(await c.get('/api/admin/analytics/report?preset=7d'))).data;
    expect(r.range.days).toBe(7); expect(r.series).toHaveLength(7); expect(r.series.at(-1).day).toBe(day(0));
    expect(r.totals).toMatchObject({ projectViews: 5, stars: 1, inquiryOpens: 1, pageViews: 1 });
    expect(r.devices).toEqual({ mobile: 3, desktop: 5 });
    expect(r.sources).toEqual({ search: 4, social: 1, direct: 1 });
    expect(r.gate).toEqual({ switchActivations: 1, warningPageViews: 1, acknowledgementsAndGrants: 1, returnsToStandard: 1 });
    expect(r.topProjects[0]).toMatchObject({ slug: 'alpha', views: 4, stars: 1, opens: 1, id: a.id }); expect(r.topProjects[1]).toMatchObject({ slug: 'beta', views: 1 });
    expect(JSON.stringify(r)).not.toMatch(/GATE/); expect(r.previous).toBeUndefined();
  });
  it('compares with the previous period of equal length and reports percentage change', async () => {
    const c = client(t.app); await c.login(); await seed(c);
    const r = (await json(await c.get(`/api/admin/analytics/report?from=${day(6)}&to=${day(0)}&compare=true`))).data;
    expect(r.previous.range).toEqual({ from: day(13), to: day(7), days: 7 });
    expect(r.previous.totals.projectViews).toBe(2); expect(r.changePercent.projectViews).toBe(150); expect(r.changePercent.stars).toBeNull();
  });
  it('validates ranges', async () => {
    const c = client(t.app); await c.login();
    for (const q of ['from=2026-12-10&to=2026-12-01', 'from=2024-01-01&to=2026-12-01', 'from=bad', 'preset=year', 'x=1']) expect((await c.get(`/api/admin/analytics/report?${q}`)).status, q).toBe(422);
    expect((await client(t.app).get('/api/admin/analytics/report')).status).toBe(401);
  });
  it('records a validated traffic source on events and rejects unknown ones', async () => {
    const c = client(t.app); await c.login(); const p = (await json(await c.post('/api/admin/projects', projectBody()))).data;
    await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
    const send = (body) => t.app.request('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Mobile Chrome' }, body: JSON.stringify(body) });
    expect((await send({ type: 'PROJECT_VIEW', projectId: p.id, visitId: 'visit-12345678', source: 'search' })).status).toBe(204);
    expect((await send({ type: 'PROJECT_VIEW', projectId: p.id, visitId: 'visit-12345678', source: 'https://evil.test/?q=1' })).status).toBe(422);
    expect((await t.pool.query('select source, device from analytics_events')).rows).toEqual([{ source: 'search', device: 'mobile' }]);
  });
});

describe('conversion, clicks, announcements and web vitals', () => {
  const post = (body) => t.app.request('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'user-agent': 'Mozilla/5.0 Chrome/120' }, body: JSON.stringify(body) });
  const vital = (o) => ({ type: 'WEB_VITAL', visitId: 'visit-abcdef-1', path: '/projects/atlas', ...o });

  it('reports per-project conversion, the most clicked project and per-announcement click-through', async () => {
    const c = client(t.app); await c.login(); const { a, b } = await seed(c);
    for (let i = 0; i < 3; i++) await ev('PROJECT_CLICK', b.id, day(1)); await ev('PROJECT_CLICK', a.id, day(1));
    const ann = (await t.pool.query(`insert into announcements (caption) values ('Launch week') returning id`)).rows[0].id;
    for (const h of ['x1', 'x2', 'x3', 'x4']) await t.pool.query('insert into announcement_impressions (announcement_id, session_hash, day) values ($1, $2, $3)', [ann, h, day(0)]);
    await t.pool.query('insert into announcement_clicks (announcement_id, session_hash, day) values ($1, $2, $3)', [ann, 'x1', day(0)]);
    const r = (await json(await c.get('/api/admin/analytics/report?preset=7d'))).data;
    expect(r.totals.projectClicks).toBe(4);
    expect(r.mostClickedProject).toMatchObject({ slug: 'beta', clicks: 3 });
    expect(r.topProjects.find((p) => p.slug === 'alpha')).toMatchObject({ conversionRate: 25, starRate: 25, clicks: 1 });
    expect(r.topProjects.find((p) => p.slug === 'beta').conversionRate).toBe(0);
    expect(r.announcements).toEqual([{ id: ann, caption: 'Launch week', impressions: 4, clicks: 1, clickThroughRate: 25 }]);
  });

  it('stores web vitals without counting them as visits, and reports p75, ratings and slow pages', async () => {
    const c = client(t.app); await c.login();
    for (const v of [1000, 2000, 3000, 4800]) expect((await post(vital({ metric: 'LCP', value: v }))).status).toBe(204);
    expect((await post(vital({ metric: 'LCP', value: 900, path: '/lab' }))).status).toBe(204);
    expect((await post(vital({ metric: 'CLS', value: 0.02 }))).status).toBe(204);
    const r = (await json(await c.get('/api/admin/analytics/report?preset=today'))).data;
    expect(r.webVitals.LCP).toEqual({ samples: 5, p75: 3000, rating: 'needs-improvement' });
    expect(r.webVitals.CLS).toMatchObject({ samples: 1, rating: 'good' }); expect(r.webVitals.INP).toEqual({ samples: 0, p75: null, rating: null });
    expect(r.slowPages).toEqual([{ path: '/projects/:slug', samples: 4, lcpP75: 3000 }]);
    expect(r.totals.pageViews).toBe(0); expect(r.devices).toEqual({});
  });

  it('refuses malformed, out-of-range and restricted-path vitals', async () => {
    for (const bad of [{ metric: 'LCP' }, { metric: 'LCP', value: 'fast' }, { metric: 'FOO', value: 1 }, { metric: 'LCP', value: 1, extra: 1 }]) expect((await post(vital(bad))).status, JSON.stringify(bad)).toBe(422);
    expect((await post(vital({ metric: 'LCP', value: -5 }))).status).toBe(204);
    expect((await post(vital({ metric: 'LCP', value: 1000, path: '/restricted/projects' }))).status).toBe(204);
    expect((await t.pool.query(`select count(*)::int n from analytics_events where type = 'WEB_VITAL'`)).rows[0].n).toBe(0);
  });
});
