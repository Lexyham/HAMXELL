import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { boot, client, OWNER, png, projectBody } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(() => t.stop());
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const VTT = 'WEBVTT\n\n00:00.000 --> 00:01.000\nDraft words\n';
async function setup() {
  const owner = client(t.app); await owner.login();
  const up = async (w) => (await (await owner.post('/api/admin/media?alt=x', await png(w, 30), { raw: true, headers: { 'content-type': 'image/png' } })).json()).data.id;
  const mine = await up(40); const other = await up(41);
  const mk = async (slug) => (await (await owner.post('/api/admin/projects', projectBody({ slug, name: slug }))).json()).data.id;
  const a = await mk('draft-a'); const b = await mk('draft-b');
  await t.pool.query('update projects set cover_media_id = $2 where id = $1', [a, mine]);
  await t.pool.query('update projects set cover_media_id = $2 where id = $1', [b, other]);
  await t.pool.query("update media set kind = 'VIDEO', mime_type = 'video/mp4', captions = $2 where id = $1", [mine, JSON.stringify([{ lang: 'en', label: 'English', vtt: VTT }])]);
  const { url } = (await (await owner.post(`/api/admin/projects/${a}/preview-link`)).json()).data;
  const q = new URL(url, 'http://x').searchParams;
  const grant = `hx_preview_${a}=${q.get('exp')}.${q.get('sig')}`;
  return { owner, a, b, mine, other, grant, api: url.replace('/preview/', '/api/v1/preview/projects/') };
}
const get = (url, cookie, headers = {}) => t.app.request(url, { headers: { ...headers, ...(cookie ? { cookie } : {}) } });
const mediaUrls = (id) => [`/media/${id}`, `/media/${id}/captions`, `/media/${id}/captions/en`];
const expectClosed = async (id, cookie) => { for (const u of mediaUrls(id)) expect((await get(u, cookie)).status, u).toBe(404); };

describe('draft preview authorization', () => {
  it('needs both the owner session and the signature', async () => {
    const s = await setup();
    expect((await get(s.api)).status).toBe(404);                         // link only
    expect((await get(s.api, s.owner.cookie)).status).toBe(200);         // both
    await expectClosed(s.mine);                                          // anonymous
    await expectClosed(s.mine, s.grant);                                 // signature without session
    await expectClosed(s.mine, s.owner.cookie);                          // session without signature
  });

  it('serves the draft video, Range and captions privately', async () => {
    const s = await setup(); const cookie = `${s.owner.cookie}; ${s.grant}`;
    for (const u of mediaUrls(s.mine)) {
      const r = await get(u, cookie);
      expect(r.status, u).toBe(200);
      expect(r.headers.get('cache-control')).toBe('private, no-store');
      expect(r.headers.get('x-robots-tag')).toMatch(/noindex/);
      expect(r.headers.get('location')).toBeNull();
    }
    const part = await get(`/media/${s.mine}`, cookie, { range: 'bytes=0-9' });
    expect(part.status).toBe(206);
    expect((await part.arrayBuffer()).byteLength).toBe(10);
  });

  it('is limited to the signed project', async () => {
    const s = await setup();
    await expectClosed(s.other, `${s.owner.cookie}; ${s.grant}`);
    const [name, value] = s.grant.split('=');
    await expectClosed(s.other, `${s.owner.cookie}; ${name.replace(s.a, s.b)}=${value}`);
  });

  it('rejects tampered, expired and other-session signatures', async () => {
    const s = await setup();
    await expectClosed(s.mine, `${s.owner.cookie}; ${s.grant.slice(0, -4)}AAAA`);
    await expectClosed(s.mine, `${s.owner.cookie}; ${s.grant.replace(/=\d+\./, `=${Date.now() - 1000}.`)}`);
    const second = client(t.app); await second.login();
    await expectClosed(s.mine, `${second.cookie}; ${s.grant}`);
    expect((await get(s.api, second.cookie)).status).toBe(404);
  });

  it('closes on logout', async () => {
    const s = await setup(); const cookie = s.owner.cookie;
    expect((await s.owner.post('/api/admin/auth/logout')).status).toBe(200);
    await expectClosed(s.mine, `${cookie}; ${s.grant}`);
    expect((await get(s.api, cookie)).status).toBe(404);
  });

  it.each([['deleted', 'deleted_at = now()'], ['private', 'is_private = true']])('never serves %s media', async (_n, change) => {
    const s = await setup();
    await t.pool.query(`update media set ${change} where id = $1`, [s.mine]);
    await expectClosed(s.mine, `${s.owner.cookie}; ${s.grant}`);
  });

  it('is not opened by a restricted-gate grant', async () => {
    const s = await setup();
    const spy = vi.spyOn(t.services.restricted, 'check').mockResolvedValue({ granted: true });
    await expectClosed(s.mine);
    await expectClosed(s.mine, s.grant);
    expect((await get(s.api)).status).toBe(404);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
