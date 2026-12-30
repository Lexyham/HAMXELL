import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, png, makeGlb } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const data = async (r) => (await r.json()).data;
const PDF = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n${' '.repeat(40)}\n%%EOF`);

async function setup() {
  const c = client(t.app); await c.login();
  const p = await data(await c.post('/api/admin/projects', projectBody()));
  const upload = async (path, bytes, type) => (await data(await c.post(path, bytes, { raw: true, headers: { 'content-type': type } }))).id;
  const image = async (w) => upload('/api/admin/media?alt=x', await png(w, 30), 'image/png');
  const base = `/api/admin/projects/${p.id}/sections`;
  const add = (blockType, value) => c.post(base, { heading: blockType, blockType, data: value });
  // Every state change needs the current version.
  const current = async () => data(await c.get(`/api/admin/projects/${p.id}`));
  const set = async (patch) => c.patch(`/api/admin/projects/${p.id}`, { ...patch, expectedVersion: (await current()).version });
  const act = async (name) => c.post(`/api/admin/projects/${p.id}/${name}`, { expectedVersion: (await current()).version });
  return { c, p, base, add, set, act, upload, image };
}
const status = async (id, cookie) => (await t.app.request(`/media/${id}`, cookie ? { headers: { cookie } } : {})).status;
const grant = async () => {
  const r = await t.app.request('/api/v1/restricted/access', { method: 'POST', headers: { origin: 'http://localhost:4321', 'content-type': 'application/json' }, body: JSON.stringify({ responsibility: true, risksRead: true, ageDeclaration: true }) });
  return r.headers.get('set-cookie').split(';')[0];
};

describe('project media through the publishing journey', () => {
  it('grants access from block references only, at every stage', async () => {
    const { c, p, base, add, set, act, upload, image } = await setup();
    const shown = await image(40); const spare = await image(41); const mentioned = await image(42);
    const doc = await upload('/api/admin/media/document?alt=x&name=a.pdf', PDF, 'application/pdf');
    const model = await upload('/api/admin/media/model?alt=x&name=a.glb', makeGlb(), 'model/gltf-binary');
    const pic = await data(await add('image', { mediaId: shown, alt: 'Screen' }));
    await add('document', { mediaId: doc, title: 'Notes' });
    await add('model', { mediaId: model, alt: 'Part' });
    await add('code', { code: `/media/${mentioned}`, caption: mentioned });
    const files = [shown, doc, model];

    // Draft: closed to visitors, open to the owner's preview only.
    for (const id of files) expect(await status(id)).toBe(404);
    const { url } = await data(await c.post(`/api/admin/projects/${p.id}/preview-link`));
    const q = new URL(url, 'http://x').searchParams;
    const preview = `${c.cookie}; hx_preview_${p.id}=${q.get('exp')}.${q.get('sig')}`;
    for (const id of files) expect(await status(id, preview)).toBe(200);
    expect(await status(mentioned, preview)).toBe(404);

    await set({ publicationStatus: 'PUBLISHED' });
    for (const id of files) expect(await status(id)).toBe(200);
    expect(await status(mentioned)).toBe(404);
    expect(await status(spare)).toBe(404);

    // Replace the picture, then reorder: the old file closes at once.
    await c.patch(`${base}/${pic.id}`, { data: { mediaId: spare, alt: 'New screen' }, expectedRevision: pic.revision });
    expect(await status(shown)).toBe(404);
    expect(await status(spare)).toBe(200);
    const ids = (await data(await c.get(base))).map((s) => s.id).reverse();
    expect((await c.put(`${base}/order`, { orderedIds: ids })).status).toBe(200);
    expect(await status(spare)).toBe(200);

    await set({ publicationStatus: 'RESTRICTED' });
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(404);
    expect((await t.app.request('/api/v1/restricted/projects/atlas')).status).toBe(403);
    expect(await status(spare)).toBe(404);
    const cookie = await grant();
    expect(await status(spare, cookie)).toBe(200);
    expect(await status(mentioned, cookie)).toBe(404);

    await act('archive');
    expect(await status(spare, cookie)).toBe(404);
    await act('unarchive');
    expect(await status(spare, await grant())).toBe(200);

    await c.del(`${base}/${pic.id}`);
    expect(await status(spare, await grant())).toBe(404);
  });

  it('refuses a non-image file where a picture is rendered', async () => {
    const { add, upload, image } = await setup();
    const doc = await upload('/api/admin/media/document?alt=x&name=a.pdf', PDF, 'application/pdf');
    const ok = await image(40);
    expect((await add('image', { mediaId: doc, alt: 'x' })).status).toBe(422);
    expect((await add('gallery', { items: [{ mediaId: ok, alt: 'x' }, { mediaId: doc, alt: 'y' }] })).status).toBe(422);
    expect((await add('before_after', { beforeMediaId: ok, afterMediaId: doc, beforeAlt: 'x', afterAlt: 'y' })).status).toBe(422);
    expect((await add('video', { url: 'https://example.com/v', posterMediaId: doc })).status).toBe(422);
  });

  it('keeps an archived project’s release files out of the public changelog', async () => {
    const { c, p, set, act, image } = await setup();
    const shot = await image(40);
    await set({ publicationStatus: 'PUBLISHED' });
    await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.0.0', title: 'First', releasedAt: '2026-01-01T00:00:00Z', mediaIds: [shot], visibility: 'PUBLIC_CHANGELOG' });
    expect(await status(shot)).toBe(200);
    await act('archive');
    expect(await status(shot)).toBe(404);
    const { items } = await data(await t.app.request('/api/v1/changelog'));
    expect(items[0]).toMatchObject({ title: 'First', media: [] });
  });
});
