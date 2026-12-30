import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });
const json = (r) => r.json();
const view = (projectId, hash, ageDays = 1) => t.pool.query(`insert into analytics_events (type, project_id, session_hash, device, day, created_at) values ('PROJECT_VIEW', $1, $2, 'desktop', to_char(now() - ($3 * interval '1 day'), 'YYYY-MM-DD'), now() - ($3 * interval '1 day'))`, [projectId, hash, ageDays]);

async function mk(c, o) {
  const p = (await json(await c.post('/api/admin/projects', projectBody(o)))).data;
  return (await json(await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version }))).data;
}
const names = async (q) => (await json(await t.app.request(`/api/v1/projects?${q}`))).data.items.map((p) => p.name);

describe('most popular sort (§4.4)', () => {
  it('ranks by distinct viewer sessions, not raw view counts', async () => {
    const c = client(t.app); await c.login();
    const a = await mk(c, { name: 'Alpha', slug: 'alpha' }); const b = await mk(c, { name: 'Beta', slug: 'beta' }); const g = await mk(c, { name: 'Gamma', slug: 'gamma' });
    for (let i = 0; i < 5; i++) await view(a.id, i < 3 ? 'same-session' : 'second-session');
    await view(b.id, 's1'); await view(b.id, 's2'); await view(b.id, 's3');
    await view(g.id, 's1');
    await t.cache.invalidate(['projects']);
    expect(await names('sort=popular')).toEqual(['Beta', 'Alpha', 'Gamma']);
  });
  it('ignores views older than 90 days and non-view events', async () => {
    const c = client(t.app); await c.login();
    const a = await mk(c, { name: 'Alpha', slug: 'alpha' }); const b = await mk(c, { name: 'Beta', slug: 'beta' });
    for (const h of ['s1', 's2', 's3']) await view(a.id, h, 120);
    await view(b.id, 's1');
    await t.pool.query(`insert into analytics_events (type, project_id, session_hash, device, day) values ('STAR', $1, 'x1', 'desktop', to_char(now(), 'YYYY-MM-DD')), ('STAR', $1, 'x2', 'desktop', to_char(now(), 'YYYY-MM-DD'))`, [a.id]);
    await t.cache.invalidate(['projects']);
    expect((await names('sort=popular'))[0]).toBe('Beta');
  });
  it('pages through the sort without repeating or dropping projects', async () => {
    const c = client(t.app); await c.login();
    const ps = []; for (const n of ['A', 'B', 'C', 'D', 'E']) ps.push(await mk(c, { name: n, slug: 'proj-' + n.toLowerCase() }));
    for (let i = 0; i < ps.length; i++) for (let j = 0; j <= i; j++) await view(ps[i].id, `s${j}`);
    await t.cache.invalidate(['projects']);
    const seen = []; let cursor = '';
    for (let guard = 0; guard < 6; guard++) {
      const r = (await json(await t.app.request(`/api/v1/projects?sort=popular&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`))).data;
      seen.push(...r.items.map((p) => p.name)); if (!r.nextCursor) break; cursor = r.nextCursor;
    }
    expect(seen).toEqual(['E', 'D', 'C', 'B', 'A']);
  });
  it('never exposes restricted projects through the standard popular list', async () => {
    const c = client(t.app); await c.login();
    const p = (await json(await c.post('/api/admin/projects', projectBody({ name: 'Hidden', slug: 'hidden' })))).data;
    await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'RESTRICTED', expectedVersion: p.version });
    await view(p.id, 's1');
    expect(await names('sort=popular')).not.toContain('Hidden');
  });
});

describe('project type filter (§4.4)', () => {
  it('filters by type and rejects unknown types', async () => {
    const c = client(t.app); await c.login();
    await mk(c, { name: 'Lib', slug: 'lib', projectType: 'OPEN_SOURCE' }); await mk(c, { name: 'Shop', slug: 'shop', projectType: 'COMMERCIAL' });
    expect(await names('type=OPEN_SOURCE')).toEqual(['Lib']);
    expect(await names('type=COMMERCIAL')).toEqual(['Shop']);
    expect((await t.app.request('/api/v1/projects?type=NOPE')).status).toBe(422);
  });
});

describe('worker heartbeat and JSON feeds', () => {
  it('reports the worker in the admin health check', async () => {
    const c = client(t.app); await c.login();
    const r = (await json(await c.get('/api/admin/health'))).data;
    expect(r.worker).toMatchObject({ running: expect.any(Boolean), healthy: true });
  });
  it('serves valid JSON Feed documents', async () => {
    for (const p of ['/journal/feed.json', '/changelog/feed.json']) {
      const r = await t.app.request(p);
      expect(r.status).toBe(200); expect(r.headers.get('content-type')).toContain('application/feed+json');
      const body = await r.json(); expect(body.version).toBe('https://jsonfeed.org/version/1.1'); expect(Array.isArray(body.items)).toBe(true);
    }
  });
});
