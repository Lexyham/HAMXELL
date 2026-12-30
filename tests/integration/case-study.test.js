import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, png } from '../helpers.js';
import { SAMPLES, ID } from '../case-study-samples.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const data = async (r) => (await r.json()).data;
async function setup() {
  const c = client(t.app); await c.login();
  const p = await data(await c.post('/api/admin/projects', projectBody()));
  const media = await data(await c.post('/api/admin/media?alt=x', await png(), { raw: true, headers: { 'content-type': 'image/png' } }));
  const base = `/api/admin/projects/${p.id}/sections`;
  const add = async (type, value) => data(await c.post(base, type === 'rich_text' ? { heading: type, body: value.text }
    : { heading: type, blockType: type, data: JSON.parse(JSON.stringify(value).replaceAll(ID, media.id)) }));
  const publish = (publicationStatus) => c.patch(`/api/admin/projects/${p.id}`, { publicationStatus, expectedVersion: p.version });
  return { c, p, base, add, publish };
}
const page = async () => data(await t.app.request('/api/v1/projects/atlas'));

describe('case-study blocks', () => {
  it('creates, edits, reorders, reloads and deletes all 13 types', async () => {
    const { c, base, add, publish } = await setup();
    const made = [];
    for (const [type, value] of Object.entries(SAMPLES)) made.push(await add(type, value));
    for (const s of made) {
      const body = s.blockType === 'rich_text' ? { body: 'Edited.' } : { data: s.data };
      const res = await c.patch(`${base}/${s.id}`, { heading: `${s.heading} edited`, ...body, expectedRevision: s.revision });
      expect(res.status, s.blockType).toBe(200);
    }
    const order = made.map((s) => s.id).reverse();
    expect((await c.put(`${base}/order`, { orderedIds: order })).status).toBe(200);
    expect((await data(await c.get(base))).map((s) => s.id)).toEqual(order);
    await publish('PUBLISHED');
    expect((await page()).sections.map((s) => s.id)).toEqual(order);
    expect((await c.del(`${base}/${order[0]}`)).status).toBe(204);
    expect((await page()).sections).toHaveLength(12);
  });

  it('leaves an unrenderable section off the page and lets the owner repair it', async () => {
    const { c, base, add, publish } = await setup();
    const s = await add('timeline', SAMPLES.timeline); await add('quote', SAMPLES.quote);
    await t.pool.query(`update project_sections set data = '{"items":"oops"}'::jsonb where id = $1`, [s.id]);
    await publish('PUBLISHED');
    expect((await page()).sections.map((x) => x.blockType)).toEqual(['quote']);
    const [broken] = await data(await c.get(base));
    expect(broken).toMatchObject({ needsRecovery: true, storedType: 'timeline', storedData: { items: 'oops' } });
    await c.patch(`${base}/${s.id}`, { blockType: 'timeline', data: SAMPLES.timeline, expectedRevision: broken.revision });
    expect((await page()).sections).toHaveLength(2);
  });

  it('keeps draft and restricted sections out of the public API', async () => {
    const { add, publish } = await setup();
    await add('statement', { text: 'Secret wording' });
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(404);
    await publish('RESTRICTED');
    expect((await t.app.request('/api/v1/projects/atlas')).status).toBe(404);
    const res = await t.app.request('/api/v1/restricted/projects/atlas');
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('Secret wording');
  });

  it('gives preview the same sections as the published page, without hidden ones', async () => {
    const { c, p, base, add } = await setup();
    await add('statement', SAMPLES.statement); const h = await add('quote', SAMPLES.quote);
    await c.patch(`${base}/${h.id}`, { isVisible: false, expectedRevision: h.revision });
    const link = await data(await c.post(`/api/admin/projects/${p.id}/preview-link`, {}));
    const preview = await data(await c.get(link.url.replace('/preview/', '/api/v1/preview/projects/')));
    expect(preview.sections.map((s) => s.blockType)).toEqual(['statement']);
  });

  it('stops at 100 sections', async () => {
    const { c, p, base, add } = await setup();
    await t.pool.query(`insert into project_sections (project_id, heading, position) select $1, 'x', g from generate_series(0, 99) g`, [p.id]);
    expect((await add('quote', SAMPLES.quote))).toBeUndefined();
    expect(await data(await c.get(base))).toHaveLength(100);
  });
});
