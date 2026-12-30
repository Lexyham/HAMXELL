import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const setup = async () => {
  const c = client(t.app); await c.login();
  const mk = async (slug, status) => {
    const p = (await (await c.post('/api/admin/projects', projectBody({ slug, name: slug }))).json()).data;
    return (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: status, expectedVersion: p.version })).json()).data;
  };
  await mk('pub-one', 'PUBLISHED'); await mk('unl-one', 'UNLISTED'); await mk('res-one', 'RESTRICTED');
  await c.post('/api/admin/projects', projectBody({ slug: 'draft-one', name: 'draft-one' }));
  return c;
};

describe('sitemap and robots (§2.9)', () => {
  it('lists only published projects: never draft, unlisted or restricted slugs', async () => {
    await setup();
    const xml = await (await t.app.request('/sitemap.xml')).text();
    expect(xml).toContain('/projects/pub-one');
    for (const hidden of ['unl-one', 'res-one', 'draft-one']) expect(xml).not.toContain(hidden);
    expect(xml).toContain('/privacy</loc>');
  });
  it('sitemap updates when a project is unpublished', async () => {
    const c = await setup();
    expect(await (await t.app.request('/sitemap.xml')).text()).toContain('pub-one');
    const list = (await (await c.get('/api/admin/projects')).json()).data;
    const p = (list.items ?? list).find((x) => x.slug === 'pub-one');
    await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'DRAFT', expectedVersion: p.version });
    expect(await (await t.app.request('/sitemap.xml')).text()).not.toContain('pub-one');
  });
  it('robots.txt blocks the admin, API, preview and restricted paths and points to the sitemap', async () => {
    const txt = await (await t.app.request('/robots.txt')).text();
    for (const d of ['/api/', '/backdoor', '/preview/', '/restricted']) expect(txt).toContain(`Disallow: ${d}`);
    expect(txt).toMatch(/Sitemap: \S+\/sitemap\.xml/);
  });
});

describe('admin health (§22)', () => {
  it('requires authentication and reports database, migrations, storage and the cache listener', async () => {
    expect((await t.app.request('/api/admin/health')).status).toBe(401);
    const c = client(t.app); await c.login();
    const r = await c.get('/api/admin/health'); const body = (await r.json()).data;
    expect(body.database.ok).toBe(true); expect(body.database.migrations).toBeGreaterThanOrEqual(3);
    expect(body.storage.ok).toBe(true);
    expect(['ok', 'degraded']).toContain(body.status);
    expect(r.status).toBe(body.status === 'ok' ? 200 : 503);
  });
});

describe('project share card (§3)', () => {
  it('serves a 1200x630 PNG for published projects and 404 for drafts, restricted and unknown', async () => {
    const c = client(t.app); await c.login();
    const mk = async (o, status) => { const p = (await (await c.post('/api/admin/projects', projectBody(o))).json()).data; if (!status) return p; return (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: status, expectedVersion: p.version })).json()).data; };
    await mk({ name: 'Atlas', slug: 'atlas' }, 'PUBLISHED'); await mk({ name: 'Draft', slug: 'draft' }); await mk({ name: 'Forge', slug: 'forge' }, 'RESTRICTED');
    const ok = await t.app.request('/api/v1/projects/atlas/card.png');
    expect(ok.status).toBe(200); expect(ok.headers.get('content-type')).toBe('image/png'); expect(ok.headers.get('cache-control')).toContain('public');
    const meta = await (await import('sharp')).default(Buffer.from(await ok.arrayBuffer())).metadata(); expect([meta.width, meta.height]).toEqual([1200, 630]);
    for (const s of ['draft', 'forge', 'nope']) expect((await t.app.request(`/api/v1/projects/${s}/card.png`)).status, s).toBe(404);
  });
});
