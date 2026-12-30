import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot, client, OWNER } from '../helpers.js';

let t; let c;
beforeAll(async () => { t = await boot(); await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); c = client(t.app); await c.login(); });
afterAll(async () => { await t.stop(); });
const css = async () => (await t.app.request('/theme.css')).text();
const put = (value) => c.put('/api/admin/settings/site.theme', { value });

describe('theme editor API', () => {
  it('stores only a mode, rejects colours, and restores legacy records safely', async () => {
    expect(await css()).toMatch(/^:root,:root \[data-tone=dark\]\{--bg-canvas:#101513/);
    expect((await put({ bg: '#000000' })).status).toBe(422);
    expect((await put('auto')).status).toBe(422);
    expect((await put('light')).status).toBe(200);
    expect(await css()).toMatch(/^:root,:root \[data-tone=dark\]\{--bg-canvas:#F4F1E8/);
    // A row written by the old editor: read as dark, never applied, and kept as history on the next save.
    const legacy = { bg: '#07080A', gold: '#F5AE00' };
    await t.pool.query("update site_settings set value = $1::jsonb where key = 'site.theme'", [JSON.stringify(legacy)]);
    expect((await put('light')).status).toBe(200);
    const list = (await (await c.get('/api/admin/settings/site.theme/snapshots')).json()).data;
    const old = list.find((x) => typeof x.snapshot === 'object');
    expect(old.snapshot).toEqual(legacy);
    expect((await c.post('/api/admin/settings/site.theme/rollback', { snapshotId: old.id })).status).toBe(200);
    const after = await css();
    expect(after).toMatch(/^:root,:root \[data-tone=dark\]\{--bg-canvas:#101513/);
    expect(after).not.toContain('F5AE00');
    expect((await t.app.request('/theme-init.js')).headers.get('content-type')).toMatch(/javascript/);
    expect((await t.app.request('/backdoor/theme-rules.js')).headers.get('content-type')).toMatch(/javascript/);
  });
});
