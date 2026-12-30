import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_THEME, THEME_INIT, themeCss } from '../shared/validation/theme.js';
import { logoSvg } from '../shared/branding/logo.js';

if (process.env.NODE_ENV === 'production') {
  console.error('The preview server shows synthetic data and will not run with NODE_ENV=production. Use npm start.');
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adminDir = path.join(root, 'apps', 'admin', 'public');
const astroBin = path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs');
const astro = spawn(process.execPath, [astroBin, 'dev', '--host', '127.0.0.1', '--port', '4322'], {
  cwd: path.join(root, 'apps', 'web'),
  env: { ...process.env, INTERNAL_API_ORIGIN: 'http://127.0.0.1:4321' },
  stdio: 'inherit',
});

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
};

const now = new Date().toISOString();
const projects = [
  { id: 'preview-project-1', name: 'HAMXELL Core', slug: 'hamxell-core', summary: 'A living product showcase and owner workspace.', description: 'A full-stack portfolio platform with CMS, CRM, analytics and a developer vault.', lifecycleStatus: 'IN_DEVELOPMENT', publicationStatus: 'PUBLISHED', layout: 'CASE_STUDY', tags: ['portfolio', 'cms'], technologies: ['Astro', 'Hono', 'PostgreSQL'], category: 'Platform', isFeatured: true, isExperimental: false, demoClass: 'LIVE_WORKING_PRODUCT', externalUrl: null, coverMediaId: null, publishedAt: now, createdAt: now, updatedAt: now, version: 3 },
  { id: 'preview-project-2', name: 'Preview Lab', slug: 'preview-lab', summary: 'A controlled environment for experiments and motion studies.', description: 'An experimental product surface used to test interaction and presentation patterns.', lifecycleStatus: 'PROTOTYPE', publicationStatus: 'PUBLISHED', layout: 'LAB_EXPERIMENT', tags: ['experiment'], technologies: ['Astro', 'Canvas'], category: 'Lab', isFeatured: false, isExperimental: true, demoClass: 'CONTROLLED_PREVIEW', externalUrl: null, coverMediaId: null, publishedAt: now, createdAt: now, updatedAt: now, version: 2 },
];

const settings = {
  'site.identity': { title: 'HAMXELL', description: 'HAMXELL is a living showcase of software, tools and experiments.', contactEmail: 'hello@hamxell.com', footerText: '', socialLinks: [] },
  'site.navigation': { links: [['Projects', '/projects'], ['Lab', '/lab'], ['Capabilities', '/capabilities'], ['Journal', '/journal'], ['Changelog', '/changelog'], ['About', '/about'], ['Contact', '/contact']].map(([label, href]) => ({ label, href })) },
  'site.motion': { level: 'FULL' },
  'site.home': { sections: [{ id: 'flagship', visible: true }, { id: 'capabilities', visible: true }, { id: 'lab', visible: true }, { id: 'contact', visible: true }] },
  'site.maintenance': { enabled: false, message: '' },
  'site.seo': { titleSuffix: ' — HAMXELL', defaultDescription: 'HAMXELL projects and experiments.', defaultOgImageMediaId: null },
  'site.theme': DEFAULT_THEME,
};

const readJson = async (req) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  if (!body) return {};
  try { return JSON.parse(body); } catch { return {}; }
};

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const ok = (res, data = {}) => json(res, 200, { data });
const apiData = (req, res, pathname) => {
  // The mock keeps the default mode in memory so Save and the reloaded stylesheet agree.
  if (req.method === 'PUT' && pathname === '/api/admin/settings/site.theme') {
    return void readJson(req).then(({ value }) => {
      if (value !== 'dark' && value !== 'light') return json(res, 422, { error: { message: 'Theme must be dark or light.' } });
      settings['site.theme'] = value;
      return ok(res, value);
    });
  }
  if (pathname === '/api/admin/auth/session') return ok(res, { csrfToken: 'preview-csrf-token', user: { id: 'preview-owner', email: 'owner@hamxell.local', name: 'Preview Owner' } });
  if (pathname === '/api/admin/dashboard') return ok(res, { projects: { byPublication: { PUBLISHED: 2, DRAFT: 1 } }, inquiries: { unread: 3, last7Days: 7 }, traffic: { projectViewsToday: 42, sameDayUniqueVisitsToday: 18, stars7Days: 6, note: 'Preview analytics. No real visitor data is collected.' }, followUpsDue: 2, vault: { expiringWithin30Days: 1 } });
  if (pathname === '/api/admin/dashboard/layout') return ok(res, { order: ['published', 'drafts', 'week', 'views'] });
  if (pathname === '/api/admin/projects') return ok(res, projects);
  if (pathname.startsWith('/api/admin/projects/')) {
    const id = pathname.split('/')[4];
    const project = projects.find((item) => item.id === id);
    if (project) return ok(res, project);
  }
  if (pathname === '/api/admin/settings') return ok(res, { settings, integrations: { email: { configured: false, provider: 'BREVO', fromEmail: 'hello@hamxell.com', fromName: 'HAMXELL', port: '' }, githubConfigured: false, aiConfigured: true } });
  if (pathname === '/api/admin/taxonomy') return ok(res, { categories: [], technologies: [], tags: [] });
  if (pathname === '/api/admin/pages') return ok(res, [{ key: 'ABOUT', title: 'About HAMXELL', summary: 'Software, experiments and honest status.', body: 'HAMXELL is a living showcase.', isPublished: true, revision: 1 }, { key: 'MANIFESTO', title: 'Manifesto', summary: 'Build useful things.', body: 'Useful over impressive.\nClarity over noise.', isPublished: true, revision: 1 }]);
  if (pathname === '/api/admin/vault/status') return ok(res, { pinSet: true, unlocked: true, lockedUntil: null });
  if (pathname === '/api/admin/vault/notes') return ok(res, [{ id: 'preview-note-1', title: 'Preview integrations', secrets: [{ id: 'preview-secret-1', label: 'API token', environment: 'DEV', masked: '••••••••ab12', expiresAt: null }], updatedAt: now }]);
  if (pathname.startsWith('/api/admin/vault/notes/')) {
    const id = pathname.split('/')[5];
    return ok(res, { id: id || 'preview-note-1', title: 'Preview integrations', body: 'Example vault note. Secrets are simulated in preview mode.', tags: ['preview'], projectId: 'preview-project-1', version: 1, secrets: [{ id: 'preview-secret-1', label: 'API token', environment: 'DEV', masked: '••••••••ab12', expiresAt: null, expired: false }] });
  }
  if (pathname === '/api/admin/vault/expiring') return ok(res, []);
  if (pathname === '/api/admin/jobs') return ok(res, { counts: { QUEUED: 1, RUNNING: 0, DONE: 18, DEAD: 0 }, items: [{ id: 'preview-job-1', kind: 'analytics.rollup', status: 'DONE', attempts: 1, maxAttempts: 3, lastError: null }] });
  if (pathname === '/api/admin/media') return ok(res, []);
  if (pathname === '/api/admin/media/unreferenced') return ok(res, { ids: [] });
  if (pathname === '/api/admin/inquiries') return ok(res, []);
  if (pathname === '/api/admin/email-templates') return ok(res, [{ id: 'preview-template-1', name: 'General reply', subject: 'Re: {{project}}', body: 'Thanks for reaching out, {{name}}.' }]);
  if (pathname === '/api/admin/imports') return ok(res, []);
  if (pathname === '/api/admin/journal') return ok(res, []);
  if (pathname === '/api/admin/capabilities') return ok(res, [{ id: 'preview-capability-1', slug: 'full-stack-development', name: 'Full-stack development', summary: 'From interface to deployment.', evidence: 'Published product work.', projectIds: ['preview-project-1'], position: 0, isVisible: true }]);
  if (pathname === '/api/admin/announcements') return ok(res, []);
  if (pathname === '/api/admin/analytics/report') return ok(res, { range: { from: '2026-12-16', to: '2026-12-22', days: 7 }, previous: null, totals: { pageViews: 328, projectViews: 142, stars: 18, unstars: 2, inquiryOpens: 24, inquiriesReceived: 7, reactions: 31, announcementImpressions: 90, announcementClicks: 12, projectClicks: 64 }, changePercent: {}, series: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${16 + i}`, PROJECT_VIEW: 12 + i * 4 })), devices: { desktop: 124, mobile: 18 }, countries: { GB: 72, US: 38, NG: 24 }, sources: { direct: 98, search: 36 }, mostClickedProject: { name: 'HAMXELL Core', clicks: 38 }, topProjects: [{ name: 'HAMXELL Core', views: 96, clicks: 38, stars: 12, starRate: 31.5, opens: 14, conversionRate: 36.8, inquiries: 5, submissionRate: 35.7 }], announcements: [], webVitals: { LCP: { p75: 2100, rating: 'needs-improvement', samples: 40 }, FCP: { p75: 1400, rating: 'good', samples: 40 }, INP: { p75: 180, rating: 'good', samples: 40 }, CLS: { p75: 0.05, rating: 'good', samples: 40 }, TTFB: { p75: 300, rating: 'good', samples: 40 } }, slowPages: [], note: 'Preview analytics data.' });
  if (pathname === '/api/admin/crm/follow-ups') return ok(res, []);
  if (pathname === '/api/admin/auth/logout') return ok(res, { loggedOut: true });
  if (pathname.includes('/auth/login')) return ok(res, { csrfToken: 'preview-csrf-token', user: { id: 'preview-owner', email: 'owner@hamxell.local', name: 'Preview Owner' } });

  if (req.method === 'GET') return ok(res, []);
  return ok(res, { preview: true, id: 'preview-result', status: 'PREVIEW' });
};

const serveAdmin = async (req, res, pathname) => {
  if (pathname.startsWith('/backdoor/theme-rules.js')) {
    try { const body = await fs.readFile(path.join(root, 'shared', 'validation', 'theme.js')); return res.writeHead(200, { 'Content-Type': mime['.js'] }) & res.end(body); } catch { return json(res, 404, { error: 'Not found' }); }
  }
  const rel = pathname.replace(/^\/backdoor\/*/, '') || 'index.html';
  const file = path.resolve(adminDir, rel);
  if (!file.startsWith(adminDir + path.sep) && file !== path.join(adminDir, 'index.html')) return json(res, 404, { error: 'Not found' });
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    const body = await fs.readFile(path.join(adminDir, 'index.html'));
    res.writeHead(200, { 'Content-Type': mime['.html'], 'Cache-Control': 'no-cache' });
    res.end(body);
  }
};

const waitForAstro = async () => {
  for (let i = 0; i < 100; i++) {
    try { const response = await fetch('http://127.0.0.1:4322/'); if (response.status < 500) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Astro preview did not start');
};

const proxyPublic = async (req, res, pathname) => {
  try {
    const target = new URL(pathname + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''), 'http://127.0.0.1:4322');
    const headers = { ...req.headers, host: '127.0.0.1:4322' };
    const response = await fetch(target, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await readJson(req).then((value) => JSON.stringify(value)) });
    res.writeHead(response.status, Object.fromEntries([...response.headers].filter(([key]) => !['transfer-encoding', 'connection'].includes(key))));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    json(res, 503, { error: 'Preview unavailable', message: error.message });
  }
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4321');
  const pathname = url.pathname;
  // The real server generates these three; without them the preview has no colours, mode switch or logo.
  const brand = { '/theme.css': [themeCss(settings['site.theme']), '.css'], '/theme-init.js': [THEME_INIT, '.js'], '/favicon.svg': [logoSvg(), '.svg'] }[pathname];
  if (brand) return res.writeHead(200, { 'Content-Type': mime[brand[1]], 'Cache-Control': 'no-store' }).end(brand[0]);
  if (pathname.startsWith('/api/admin')) return apiData(req, res, pathname);
  if (pathname.startsWith('/backdoor')) return serveAdmin(req, res, pathname);
  return proxyPublic(req, res, pathname);
});

await waitForAstro();
server.listen(4321, '127.0.0.1', () => console.log('HAMXELL preview listening at http://127.0.0.1:4321 (database-free)'));

for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) process.on(signal, () => {
  server.close(); astro.kill(signal);
  process.exit(0);
});
