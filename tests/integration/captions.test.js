import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from 'drizzle-orm';
import { boot, client, OWNER, png } from '../helpers.js';
import { isWebVtt } from '../../shared/validation/captions.js';

const VTT = 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n';
let t;
beforeAll(async () => { t = await boot(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });
afterAll(() => t.stop());

describe('captions', () => {
  it('validates WebVTT', () => {
    expect(isWebVtt(VTT)).toBe(true);
    for (const bad of ['', 'WEBVTT\n', 'hello', 'WEBVTT\n\n00:02.000 --> 00:01.000\nx', 'WEBVTT\n\nnope --> 00:01.000\nx']) expect(isWebVtt(bad)).toBe(false);
  });

  it('needs an owner, rejects non-videos and hides tracks of unpublished media', async () => {
    const owner = client(t.app); await owner.login();
    const up = await owner.post('/api/admin/media?alt=x', await png(), { raw: true, headers: { 'content-type': 'image/png' } });
    const id = (await up.json()).data.id;
    const url = `/api/admin/media/${id}/captions`;
    const body = { lang: 'en', label: 'English', vtt: VTT };
    expect((await t.app.request(url, { method: 'PUT', body: JSON.stringify(body) })).status).toBeGreaterThanOrEqual(401);
    expect((await owner.put(url, body)).status).toBe(422);
    await t.db.execute(sql`UPDATE media SET kind = 'VIDEO' WHERE id = ${id}`);
    expect((await owner.put(url, { ...body, vtt: 'junk' })).status).toBe(422);
    expect((await owner.put(url, body)).status).toBe(204);
    expect((await owner.put(url, { ...body, lang: 'fr', label: 'Francais' })).status).toBe(204);
    expect((await (await owner.get(url)).json()).data.map((x) => x.lang)).toEqual(['en', 'fr']);
    expect((await t.app.request(`/media/${id}/captions/en`)).status).toBe(404);
    expect((await owner.del(`${url}/fr`)).status).toBe(204);
    expect((await (await owner.get(url)).json()).data).toHaveLength(1);
  });
});
