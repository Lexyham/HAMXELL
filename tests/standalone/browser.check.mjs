// node tests/standalone/browser.check.mjs   (PLAYWRIGHT_DIR=/path/to/playwright if not installed in the project)
import { createRequire } from 'node:module'; import fs from 'node:fs'; import path from 'node:path';
import { server, log, opts, OUT } from './browser-server.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
await new Promise((r) => server.listen(5555, r));
const base = 'http://127.0.0.1:5555';
const browser = await chromium.launch({ channel: 'chromium' });
const results = [];
const check = async (name, fn) => { try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message.split('\n')[0]}`); } console.log(results.at(-1)); };
const ok = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async (path, o = {}) => { const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, reducedMotion: 'no-preference', ...o }); const page = await ctx.newPage(); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message)); page.on('dialog', (d) => { page.errors.push('dialog'); d.dismiss(); }); await page.goto(base + path); return page; };

const v = await open('/video');
await check('two language tracks are attached', async () => { await v.waitForFunction(() => document.querySelector('video').textTracks.length === 2); });
await check('H.264/AAC playback advances', async () => { await v.evaluate(() => document.querySelector('video').play()); await v.waitForFunction(() => { const x = document.querySelector('video'); return x.currentTime > 0.5 && x.videoWidth === 640; }, null, { timeout: 8000 }); });
const cue = (lang) => v.evaluate((l) => [...[...document.querySelector('video').textTracks].find((t) => t.language === l).activeCues ?? []].map((c) => c.text).join(), lang);
await check('cues load and follow the playhead', async () => {
  await v.evaluate(() => { const x = document.querySelector('video'); x.pause(); x.textTracks[0].mode = 'showing'; x.currentTime = 1; });
  await v.waitForFunction(() => document.querySelector('video').textTracks[0].activeCues?.[0]?.text.includes('English track'));
  await v.evaluate(() => { document.querySelector('video').currentTime = 4; });
  await v.waitForFunction(() => document.querySelector('video').textTracks[0].activeCues?.[0]?.text === 'Second English cue');
});
await check('cue is painted on the video (pixels differ with captions off)', async () => {
  await v.evaluate(() => { document.querySelector('video').currentTime = 1; }); await sleep(700);
  const on = await v.locator('video').screenshot(); fs.writeFileSync(path.join(OUT, 'cue.png'), on);
  await v.evaluate(() => { document.querySelector('video').textTracks[0].mode = 'disabled'; }); await sleep(700);
  ok(!on.equals(await v.locator('video').screenshot()), 'no visual difference');
});
await check('markup inside a cue does not execute', async () => {
  await v.evaluate(() => { const x = document.querySelector('video'); x.textTracks[1].mode = 'showing'; x.currentTime = 1; });
  await v.waitForFunction(() => document.querySelector('video').textTracks[1].activeCues?.length === 1); await sleep(300);
  ok((await v.evaluate(() => window.pwned)) === undefined && !v.errors.length, 'executed'); ok((await cue('fr')).startsWith('Bonjour'), 'fr cue');
});
await check('keyboard: a caption language can be chosen from the native controls', async () => {
  const k = await open('/video'); await k.waitForFunction(() => document.querySelector('video').textTracks.length === 2);
  await k.evaluate(() => document.querySelector('video').load()); await sleep(800);
  const cdp = await k.context().newCDPSession(k);
  const focused = async () => { const { nodes } = await cdp.send('Accessibility.getFullAXTree'); return nodes.filter((n) => n.properties?.some((p) => p.name === 'focused' && p.value.value) && !n.ignored).map((n) => `${n.role?.value}:${n.name?.value ?? ''}`).filter((s) => !s.startsWith('RootWebArea')).pop() ?? ''; };
  const seen = []; let hit = false;
  for (let i = 0; i < 14 && !hit; i++) { await k.keyboard.press('Tab'); const f = await focused(); seen.push(f); if (/caption|subtitle|more (media )?(options|controls)/i.test(f)) hit = f; }
  ok(hit, `no caption/overflow control reached: ${seen.join(' | ')}`);
  await k.keyboard.press('Enter'); await sleep(500);
  for (let i = 0; i < 12; i++) {
    const f = await focused(); seen.push(f);
    if (/english|français|captions|subtitles/i.test(f)) { await k.keyboard.press('Enter'); await sleep(400); }
    if (await k.evaluate(() => [...document.querySelector('video').textTracks].some((t) => t.mode === 'showing'))) { console.log('  keyboard path:', seen.join(' | ')); return; }
    await k.keyboard.press('Tab');
  }
  await k.screenshot({ path: path.join(OUT, 'keyboard.png') }); throw new Error(`no track enabled: ${seen.join(' | ')}`);
});
await check('missing video and captions fail quietly', async () => { const b = await open('/video-bad'); await sleep(800); ok(!b.errors.length, b.errors.join()); });

const h = await open('/home');
const card = (s) => h.locator(`a[href="/projects/${s}"]`);
const previews = () => h.locator('.preview-video').count();
await check('no video is requested before intent', async () => { await sleep(500); ok(!log.some((l) => l.path.startsWith('/api/v1/')), 'fetched early'); });
await check('hover plays a muted preview without moving the layout', async () => {
  const before = await card('alpha').boundingBox(); await card('alpha').hover();
  await h.waitForFunction(() => { const x = document.querySelector('.preview-video'); return x && x.muted && x.currentTime > 0.3 && x.classList.contains('is-playing'); }, null, { timeout: 8000 });
  ok(JSON.stringify(before) === JSON.stringify(await card('alpha').boundingBox()), 'layout moved');
});
await check('only one preview at a time, and leaving removes it', async () => {
  await card('beta').hover(); await sleep(700); ok((await previews()) === 1, `${await previews()} previews`);
  ok(await h.evaluate(() => document.querySelector('.preview-video').closest('a').href.endsWith('/beta')), 'wrong card');
  await h.mouse.move(1000, 800); ok((await previews()) === 0, 'still there');
});
await check('a passing pointer creates nothing', async () => { await card('alpha').hover(); await sleep(50); await h.mouse.move(1000, 800); await sleep(500); ok((await previews()) === 0, 'created'); });
await check('project with no video, and missing video file, keep the poster', async () => {
  await card('none').hover(); await sleep(600); ok((await previews()) === 0, 'no-video card');
  await card('broken').hover(); await sleep(900); ok(await h.evaluate(() => !document.querySelector('.preview-video.is-playing')), 'broken shown'); await h.mouse.move(1000, 800); ok(!h.errors.length, h.errors.join());
});
await check('slow media: poster stays visible, leaving cancels', async () => {
  opts.delay = 2500; const s = await open('/home'); await s.locator('a[href="/projects/alpha"]').hover(); await sleep(800);
  ok(await s.evaluate(() => !document.querySelector('.preview-video.is-playing')), 'shown before ready'); await s.mouse.move(1000, 800); await sleep(2200); ok((await s.locator('.preview-video').count()) === 0, 'left behind'); opts.delay = 0;
});
await check('keyboard focus previews; Escape and blur stop it', async () => {
  const k = await open('/home'); await k.keyboard.press('Tab'); await k.waitForFunction(() => document.querySelector('.preview-video.is-playing'), null, { timeout: 8000 });
  await k.keyboard.press('Escape'); ok((await k.locator('.preview-video').count()) === 0, 'escape');
  await k.keyboard.press('Tab'); await sleep(600); ok((await k.locator('.preview-video').count()) === 1, 'next card'); await k.keyboard.press('Tab'); await k.keyboard.press('Tab'); await k.keyboard.press('Tab'); await sleep(400); ok((await k.locator('.preview-video').count()) === 0, 'blur');
  ok(await k.evaluate(() => getComputedStyle(document.querySelector('a.flag-card')).outlineStyle !== undefined), 'focus');
});
await check('reduced motion: no preview', async () => { const r = await open('/home', { reducedMotion: 'reduce' }); await r.locator('a[href="/projects/alpha"]').hover(); await sleep(700); ok((await r.locator('.preview-video').count()) === 0, 'preview'); });
await check('touch device: no preview, tap navigates', async () => { const t = await open('/home', { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }); await t.locator('a[href="/projects/alpha"]').tap(); await t.waitForURL('**/projects/alpha'); });
await check('data saver: no preview', async () => { const ctx = await browser.newContext({ reducedMotion: 'no-preference' }); await ctx.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } })); const p = await ctx.newPage(); await p.goto(`${base}/home`); await p.locator('a[href="/projects/alpha"]').hover(); await sleep(700); ok((await p.locator('.preview-video').count()) === 0, 'preview'); });

await check('admin captions: keyboard upload, list, invalid file message, removal', async () => {
  const a = await open('/ui?v=tools'); const sum = a.locator('summary', { hasText: 'Captions' }); await sum.focus(); await a.keyboard.press('Enter');
  const d = sum.locator('..');
  const fill = async (content) => { await d.locator('input[type=file]').setInputFiles({ name: 'c.vtt', mimeType: 'text/vtt', buffer: Buffer.from(content) }); await d.getByLabel('Language code').fill('en'); await d.getByLabel('Language name').fill('English'); await d.getByRole('button', { name: 'Save captions' }).press('Enter'); };
  await fill('nonsense'); await a.getByText('Not a valid WebVTT file').waitFor({ timeout: 4000 });
  await fill('WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n'); await d.getByText('English (en)').waitFor({ timeout: 4000 });
  await d.getByRole('button', { name: 'Remove English' }).press('Enter'); await a.getByText('Captions removed.').waitFor({ timeout: 4000 }); await d.getByText('English (en)').waitFor({ state: 'detached', timeout: 4000 });
  ok(!a.errors.length, a.errors.join());
});
await check('HB-078 inbox UI: shows mail as text, schedules, cancels, lists unmatched', async () => {
  const c = await open('/ui?v=crm'); await c.getByText('Automatic follow-ups').waitFor({ timeout: 5000 });
  await c.getByLabel('Follow-up message').fill('Still interested?'); await c.getByLabel('Send follow-up at').fill('2027-01-05T09:00'); await c.getByRole('button', { name: 'Schedule follow-up' }).click(); await sleep(500);
  ok(log.some((l) => l.method === 'POST' && l.path.endsWith('/follow-ups') && /"sendAt":"2027-01-05T/.test(l.body)), 'no POST');
  await c.getByRole('button', { name: 'Cancel follow-up: Checking in' }).click(); await sleep(300); ok(log.some((l) => l.method === 'DELETE' && l.path === '/api/admin/follow-ups/f1'), 'no DELETE');
  await c.getByText('Unmatched email').click(); await c.getByText('stranger@else.test').waitFor({ timeout: 4000 });
  ok((await c.evaluate(() => window.pwned)) === undefined && !c.errors.length, `script ran or error ${c.errors}`);
});
await check('HB-078 settings form posts and clears the signing key', async () => {
  const s = await open('/ui?v=settings'); await s.getByRole('heading', { name: 'Inbound email' }).waitFor({ timeout: 5000 });
  await s.getByLabel('Inbound address (used as Reply-To)').fill('in@hamxell.test'); await s.getByLabel('Signing key').fill('k'.repeat(30)); await s.getByRole('button', { name: 'Save inbound email' }).click(); await s.getByText('stored encrypted.').waitFor({ timeout: 4000 });
  ok((await s.getByLabel('Signing key').inputValue()) === '', 'key kept'); ok(!s.errors.length, s.errors.join());
});
await browser.close(); server.close();
console.log(results.filter((r) => r.startsWith('PASS')).length, 'passed;', results.filter((r) => r.startsWith('FAIL')).length, 'failed');
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
