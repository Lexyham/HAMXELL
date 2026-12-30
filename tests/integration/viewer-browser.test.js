/* global document, customElements, self, window */
import fs from 'node:fs';
import { it, expect } from 'vitest';
import { serve } from '@hono/node-server';
import { chromium } from 'playwright';
import { boot, client, OWNER, projectBody, makeGlb } from '../helpers.js';

// Needs a Chromium build: set CHROMIUM_PATH, or have Playwright's own browser installed. Skipped otherwise.
const chromePath = process.env.CHROMIUM_PATH ?? (() => { try { return chromium.executablePath(); } catch { return ''; } })();
it.skipIf(!chromePath || !fs.existsSync(chromePath))('viewer renders a GLB inside a sandboxed frame without CSP violations', async () => {
  const t = await boot(); await t.services.auth.createOwner(OWNER.email, OWNER.password);
  const c = client(t.app); await c.login();
  const m = (await (await c.post('/api/admin/media/model?alt=Triangle', makeGlb(), { raw: true })).json()).data;
  const p = (await (await c.post('/api/admin/projects', projectBody())).json()).data;
  // Attached through a model block, as the editor does: only validated media fields make a file public.
  const sec = await c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'x', blockType: 'model', data: { mediaId: m.id, alt: 'Triangle' } });
  expect(sec.status).toBe(201);
  await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version });
  const server = serve({ fetch: t.app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise((r) => server.on('listening', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: chromePath, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const logs = [];
  try {
    const page = await browser.newPage();
    page.on('console', (x) => logs.push(`${x.type()}: ${x.text()}`)); page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
    await page.route(`${origin}/embed-test`, (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><iframe id=f sandbox="allow-scripts" width=400 height=300 src="/media/${m.id}/viewer"></iframe>` }));
    await page.goto(`${origin}/embed-test`);
    const frame = await (await page.waitForSelector('#f')).contentFrame();
    const state = await frame.evaluate(() => new Promise((resolve) => {
      const el = document.querySelector('model-viewer');
      const done = (s) => resolve({ s, defined: !!customElements.get('model-viewer'), origin: self.origin, cookie: (() => { try { return document.cookie; } catch { return 'blocked'; } })(), parent: (() => { try { return !!window.parent.document; } catch { return 'blocked'; } })() });
      el.addEventListener('load', () => done('loaded')); if (el.loaded) done('loaded'); el.addEventListener('error', (e) => done('error:' + JSON.stringify(e.detail))); setTimeout(() => done('timeout'), 50000);
    }));
    expect(state, JSON.stringify(logs)).toMatchObject({ s: 'loaded' }); expect(state.origin).toBe('null'); expect(state.parent).toBe('blocked');
    expect(state.cookie).toBe('blocked');
    expect(logs.filter((l) => /Content Security Policy|violat|Refused|pageerror|error:/i.test(l))).toEqual([]);
  } finally { await browser.close(); server.close(); await t.stop(); }
}, 100000);
