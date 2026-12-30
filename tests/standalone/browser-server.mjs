// Test page server for browser.check.mjs: real front-end scripts and stylesheet, mocked APIs. Not the app server.
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const P = fileURLToPath(new URL('../..', import.meta.url));
export const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'hxc-browser-'));
const VIDEO = path.join(OUT, 'v.mp4');
execFileSync('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '6', '-map', '0:v', '-map', '1:a', '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', VIDEO]);
const { parseRange } = await import(`${P}/server/src/modules/media/range.js`);
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; frame-src 'none'";
export const log = [];
export const opts = { delay: 0 };
const vtt = (a, b) => `WEBVTT\n\n00:00.000 --> 00:02.500\n${a}\n\n00:03.000 --> 00:06.000\n${b}\n`;
let tracks = [];
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const page = (res, body, script) => { res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': CSP }); res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>h</title><link rel="stylesheet" href="/global.css"><link rel="stylesheet" href="/h.css"></head><body>${body}<script type="module" src="${script}"></script></body></html>`); };
const card = (slug) => `<li class="track-item"><a class="flag-card" href="/projects/${slug}"><span class="flag-media" data-preview="${slug}"><img src="/poster.png" alt="" width="640" height="360"></span><h3>${slug}</h3></a></li>`;
export const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  let body = ''; for await (const c of req) body += c;
  log.push({ method: req.method, path: p, body });
  if (p === '/video') return page(res, `<figure class="block-fig video-player hx-video"><video controls preload="none" playsinline width="1280" height="720"><source src="/media/m1" type="video/mp4"></video></figure>`, '/web/captions.js');
  if (p === '/video-bad') return page(res, `<figure class="video-player"><video controls preload="none" width="640" height="360"><source src="/media/bad" type="video/mp4"></video></figure>`, '/web/captions.js');
  if (p === '/home') return page(res, `<ul class="hx">${['alpha', 'beta', 'broken', 'none'].map(card).join('')}</ul>`, '/web/hover-preview.js');
  if (p === '/poster.png') { res.writeHead(200, { 'content-type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#333"/></svg>'); }
  if (p === '/h.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end('.hx{width:360px;list-style:none}.hx-video{width:900px}'); }
  if (p.startsWith('/projects/')) return page(res, '<h1>project page</h1>', '/web/captions.js');
  if (p === '/admin/theme-rules.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(`${P}/shared/validation/theme.js`)); }
  if (p === '/global.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(fs.readFileSync(`${P}/apps/web/src/styles/global.css`)); }
  const file = p.startsWith('/web/') ? `${P}/apps/web/src/scripts/${p.slice(5)}` : p.startsWith('/admin/') ? `${P}/apps/admin/public/${p.slice(7)}` : null;
  if (file) { res.writeHead(200, { 'content-type': p.endsWith('.css') ? 'text/css' : 'text/javascript' }); return res.end(fs.readFileSync(file)); }
  if (p === '/media/m1/captions') return json(res, 200, { data: [{ lang: 'en', label: 'English' }, { lang: 'fr', label: 'Français' }] });
  if (p === '/media/m1/captions/en') { res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' }); return res.end(vtt('Hello from the English track', 'Second English cue')); }
  if (p === '/media/m1/captions/fr') { res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' }); return res.end(vtt('Bonjour <script>window.pwned=1</script><img src=x onerror=alert(1)>', 'Deuxième')); }
  if (p === '/media/m1') {
    await new Promise((r) => setTimeout(r, opts.delay));
    const bytes = fs.readFileSync(VIDEO); const r = parseRange(req.headers.range, bytes.length);
    if (r && r !== 'invalid') { res.writeHead(206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${r.start}-${r.end}/${bytes.length}`, 'content-length': r.end - r.start + 1 }); return res.end(bytes.subarray(r.start, r.end + 1)); }
    res.writeHead(200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': bytes.length }); return res.end(bytes);
  }
  if (p.startsWith('/api/v1/projects/')) { const s = p.split('/').pop(); const id = { alpha: 'm1', beta: 'm1', broken: 'missing' }[s]; return json(res, 200, { data: { sections: id ? [{ blockType: 'video', data: { mediaId: id } }] : [] } }); }
  // ---- admin mocks
  if (p === '/ui') return page(res, '<main id="app"></main>', `/ui.js${u.search}`);
  if (p === '/ui.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    const view = u.searchParams.get('v');
    return res.end(view === 'tools' ? `import { projectTools } from '/admin/project-tools.js'; document.getElementById('app').append(projectTools({ version: 1, lifecycleStatus: 'LIVE' }, 'p1', () => {}, () => {}));`
      : view === 'crm' ? `import { crmView } from '/admin/crm.js'; crmView((_t, c) => document.getElementById('app').replaceChildren(...c), () => {}, 'i1');`
        : `import { settingsView } from '/admin/settings.js'; settingsView((_t, c) => document.getElementById('app').replaceChildren(...c), 'integrations');`);
  }
  if (p === '/api/admin/projects/p1/sections') return json(res, 200, { data: [{ id: 's1', heading: 'Demo', blockType: 'video', isVisible: true, revision: 1, data: { mediaId: 'm9' } }] });
  if (p === '/api/admin/media/m9/captions') {
    if (req.method === 'PUT') { const b = JSON.parse(body); if (!b.vtt.startsWith('WEBVTT')) return json(res, 422, { error: { message: 'Request validation failed', details: [{ path: 'vtt', message: 'Not a valid WebVTT file' }] } }); tracks.push(b); res.writeHead(204); return res.end(); }
    return json(res, 200, { data: tracks.map(({ lang, label }) => ({ lang, label })) });
  }
  if (p.startsWith('/api/admin/media/m9/captions/')) { tracks = tracks.filter((t) => t.lang !== p.split('/').pop()); res.writeHead(204); return res.end(); }
  const lead = { id: 'i1', name: 'Ada', email: 'ada@example.com', message: 'Hello', status: 'NEW', source: 'contact', createdAt: '2026-12-01T10:00:00Z', followUpAt: null, projectName: null, starredProjects: [], attachments: [], notes: [], events: [] };
  if (p === '/api/admin/inquiries') return json(res, 200, { data: [lead] });
  if (p === '/api/admin/inquiries/i1') return json(res, 200, { data: lead });
  if (p === '/api/admin/inquiries/i1/thread') return json(res, 200, { data: { suppressed: false, inbound: [{ subject: '<img src=x onerror="window.pwned=1">', body: '<script>window.pwned=1</script>', kind: 'REPLY', receivedAt: '2026-12-02T10:00:00Z' }], followUps: [{ id: 'f1', subject: 'Checking in', sendAt: '2027-01-01T10:00:00Z', status: 'SCHEDULED', reason: null }] } });
  if (p === '/api/admin/inbound-email/unmatched') return json(res, 200, { data: [{ from: 'stranger@else.test', subject: 'Who', body: 'me', receivedAt: '2026-12-03T10:00:00Z' }] });
  if (p === '/api/admin/settings') return json(res, 200, { data: { settings: {}, integrations: { email: { configured: false } } } });
  if (p === '/api/admin/settings/integrations/inbound-email' && req.method === 'GET') return json(res, 200, { data: { configured: false } });
  if (p.startsWith('/api/admin/')) return json(res, req.method === 'GET' ? 200 : 201, { data: [] });
  res.writeHead(404); res.end();
});
