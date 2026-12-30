import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { boot, projectBody, ORIGIN } from '../helpers.js';
import { projects, capabilities, contactMessages } from '../../server/src/database/schema.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); });

async function seed(slug, over = {}) {
  const [p] = await t.db.insert(projects).values({ ...projectBody({ slug, name: slug }), publicationStatus: 'PUBLISHED', publishedAt: new Date('2025-03-01T00:00:00Z'), ...over }).returning();
  return p;
}
const get = async (url) => { const r = await t.app.request(url); return { status: r.status, headers: r.headers, body: await r.json() }; };
const post = (url, body) => t.app.request(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'user-agent': 'Mozilla/5.0 Chrome/120' }, body: JSON.stringify(body) });
const inquiry = (o) => ({ name: 'Ada', email: 'ada@example.com', message: 'I would like a similar build.', ...o });

describe('project comparison (§2.2)', () => {
  it('returns columns in request order with type, year and capabilities', async () => {
    const a = await seed('alpha', { technologies: ['Hono'], projectType: 'API' }); const b = await seed('beta');
    await t.db.insert(capabilities).values({ slug: 'apis', name: 'API design', projectIds: [a.id] });
    const r = await get(`/api/v1/compare?ids=${b.id},${a.id}`);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.body.data.map((x) => x.slug)).toEqual(['beta', 'alpha']);
    expect(r.body.data[1]).toMatchObject({ projectType: 'API', technologies: ['Hono'], releaseYear: 2025, capabilities: ['API design'] });
  });
  it('gives restricted, draft and archived projects no metadata without a grant', async () => {
    const ok = await seed('alpha');
    const secret = await seed('secret-name', { publicationStatus: 'RESTRICTED' });
    const draft = await seed('draft-name', { publicationStatus: 'DRAFT' });
    const locked = await get(`/api/v1/compare?ids=${ok.id},${secret.id}`);
    expect(locked.body.data[1]).toEqual({ id: secret.id, state: 'locked' });
    const gone = await get(`/api/v1/compare?ids=${ok.id},${draft.id}`);
    expect(gone.body.data[1]).toEqual({ id: draft.id, state: 'unavailable' });
    expect(JSON.stringify([locked.body, gone.body])).not.toMatch(/secret-name|draft-name/);
    const old = await seed('old', { lifecycleStatus: 'ARCHIVED' });
    expect((await get(`/api/v1/compare?ids=${ok.id},${old.id}`)).body.data[1].state).toBe('unavailable');
  });
  it('accepts exactly two or three distinct ids', async () => {
    const a = await seed('alpha');
    for (const ids of [a.id, `${a.id},${a.id}`, 'x,y', Array.from({ length: 4 }, () => crypto.randomUUID()).join()]) expect((await get(`/api/v1/compare?ids=${ids}`)).status).toBe(422);
  });
});

describe('inquiry context (§4.1)', () => {
  it('stores requirements and keeps the chosen stars', async () => {
    const a = await seed('alpha'); const b = await seed('beta');
    const r = await post('/api/v1/inquiries', inquiry({ projectId: a.id, starredProjectIds: [b.id], requirements: 'Needs SSO by June' }));
    expect([r.status, await r.clone().text()]).toEqual([202, expect.any(String)]);
    const [row] = await t.db.select().from(contactMessages).where(eq(contactMessages.projectId, a.id));
    expect(row).toMatchObject({ requirements: 'Needs SSO by June', starredProjectIds: [b.id] });
  });
  it('rejects oversized requirements', async () => {
    expect((await post('/api/v1/inquiries', inquiry({ requirements: 'x'.repeat(3001) }))).status).toBe(422);
  });
});

describe('reactions and reporting', () => {
  it('counts concurrent duplicate reactions once and never errors', async () => {
    const a = await seed('alpha');
    const body = { targetType: 'PROJECT', targetId: a.id, reactionType: 'FIRE', visitId: 'visit-concurrent-1' };
    const rs = await Promise.all([1, 2, 3, 4].map(() => post('/api/v1/reactions', body)));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const [row] = await t.db.select().from(projects).where(eq(projects.id, a.id));
    expect(row.fireCount).toBeLessThanOrEqual(1);
  });
  it('reports saved projects, inquiry attachments and reaction breakdown', async () => {
    const a = await seed('alpha'); const b = await seed('beta');
    await post('/api/v1/events', { type: 'STAR', projectId: b.id, visitId: 'visit-report-1' });
    await post('/api/v1/inquiries', inquiry({ starredProjectIds: [b.id] }));
    await post('/api/v1/reactions', { targetType: 'PROJECT', targetId: a.id, reactionType: 'FIRE', visitId: 'visit-report-1' });
    const r = await t.services.analytics.report({ preset: '7d' });
    expect(r.savedProjects).toEqual([expect.objectContaining({ slug: 'beta', stars: 1, attached: 1 })]);
    expect(r.reactionBreakdown).toEqual([{ targetType: 'PROJECT', reactionType: 'FIRE', count: 1 }]);
    expect(r.series.at(-1).REACTION).toBe(1);
  });
});
