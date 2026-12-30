import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const data = async (r) => (await r.json()).data;
const mk = async (c, slug, o = {}) => data(await c.post('/api/admin/projects', projectBody({ slug, name: slug, ...o })));
const patch = (c, p, body) => c.patch(`/api/admin/projects/${p.id}`, { ...body, expectedVersion: p.version });
const publish = async (c, slug, o = {}) => data(await patch(c, await mk(c, slug, { isFeatured: true, ...o }), { publicationStatus: 'PUBLISHED' }));
const reorder = (c, list) => c.put('/api/admin/projects-featured/order', { orderedIds: list.map((p) => p.id) });
const featured = async (query = '') => data(await t.app.request(`/api/v1/projects?featured=true&sort=featured${query}`));
const slugs = (page) => page.items.map((p) => p.slug);

describe('featured project ordering', () => {
  it('lists unordered featured projects newest first, then follows the owner order', async () => {
    const c = await admin();
    const a = await publish(c, 'alpha'); await new Promise((r) => setTimeout(r, 1100));
    const b = await publish(c, 'bravo');
    expect(slugs(await featured())).toEqual(['bravo', 'alpha']);
    expect((await reorder(c, [a, b])).status).toBe(200);
    expect(slugs(await featured())).toEqual(['alpha', 'bravo']);
  });

  it('does not change versions or update times, and keeps the position private', async () => {
    const c = await admin(); const a = await publish(c, 'alpha');
    await reorder(c, [a]);
    const after = await data(await c.get(`/api/admin/projects/${a.id}`));
    expect([after.version, after.updatedAt, after.featuredPosition]).toEqual([a.version, a.updatedAt, 0]);
    expect((await featured()).items[0]).not.toHaveProperty('featuredPosition');
  });

  it('pages through ordered and unordered projects without repeats', async () => {
    const c = await admin(); const a = await publish(c, 'alpha'); const b = await publish(c, 'bravo');
    await reorder(c, [b, a]); await publish(c, 'charlie');
    const seen = []; let cursor = '';
    do {
      const page = await featured(`&limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...slugs(page)); cursor = page.nextCursor;
    } while (cursor && seen.length < 5);
    expect(seen).toEqual(['bravo', 'alpha', 'charlie']);
  });

  it('sends an unfeatured then re-featured project to the end', async () => {
    const c = await admin(); let a = await publish(c, 'alpha'); const b = await publish(c, 'bravo');
    await reorder(c, [a, b]);
    a = await data(await patch(c, a, { isFeatured: false }));
    expect(a.featuredPosition).toBeNull();
    await data(await patch(c, a, { isFeatured: true }));
    expect(slugs(await featured())).toEqual(['bravo', 'alpha']);
  });

  it('refuses a partial, repeated or unfeatured list, and anonymous callers', async () => {
    const c = await admin(); const a = await publish(c, 'alpha'); const b = await publish(c, 'bravo');
    const other = await mk(c, 'other');
    for (const list of [[a], [a, a], [a, other]]) expect((await reorder(c, list)).status).toBe(409);
    expect((await reorder(client(t.app), [a, b])).status).toBe(401);
  });
});

describe('publication controls and project type', () => {
  it('does not let a visible project lose its summary', async () => {
    const c = await admin(); const a = await publish(c, 'alpha');
    expect((await patch(c, a, { summary: '' })).status).toBe(422);
    const draft = await mk(c, 'draft');
    expect((await patch(c, draft, { summary: '' })).status).toBe(200);
  });

  it('saves the project type and filters on it', async () => {
    const c = await admin(); const a = await publish(c, 'alpha');
    await patch(c, a, { projectType: 'CLIENT_WORK' });
    expect(slugs(await featured('&type=CLIENT_WORK'))).toEqual(['alpha']);
    expect(slugs(await featured('&type=API'))).toEqual([]);
  });
});
