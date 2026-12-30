import { test, expect } from '@playwright/test';
import sharp from 'sharp';

const problems = [];
const watch = (page) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
};
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));

const ORIGIN = 'http://localhost:4399';
let csrf = '';
async function admin(request, method, url, data) {
  const res = await request.fetch(`${ORIGIN}${url}`, { method, data, headers: { origin: ORIGIN, ...(csrf ? { 'x-csrf-token': csrf } : {}) } });
  return res;
}
async function login(request) {
  const r = await request.post(`${ORIGIN}/api/admin/auth/login`, { data: { email: 'owner@hamxell.test', password: 'correct horse battery staple' }, headers: { origin: ORIGIN } });
  csrf = (await r.json()).data.csrfToken;
}
const jd = async (r) => (await r.json()).data;

test.describe.configure({ mode: 'serial' });
let seeded;

test('seed content through the admin API', async ({ request }) => {
  await login(request);
  const png = await sharp({ create: { width: 1400, height: 800, channels: 3, background: '#2865F5' } }).png().toBuffer();
  const up = async () => jd(await request.post(`${ORIGIN}/api/admin/media?alt=x`, { data: png, headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'image/png' } }));
  const cover = await up(); const after = await up();
  let p = await jd(await admin(request, 'POST', '/api/admin/projects', { name: 'Atlas Maps', slug: 'atlas-maps', summary: 'Maps from open data.', description: 'Long description.', lifecycleStatus: 'LIVE', layout: 'CASE_STUDY', projectType: 'OPEN_SOURCE', isFeatured: true, category: 'tools', tags: ['maps'], technologies: ['Astro', 'Hono'], coverMediaId: cover.id, demoClass: 'LIVE_WORKING_PRODUCT' }));
  const sec = (body) => admin(request, 'POST', `/api/admin/projects/${p.id}/sections`, body);
  await sec({ heading: 'The shot', blockType: 'image', data: { mediaId: after.id, alt: 'A dashboard', caption: 'Dashboard' } });
  await sec({ heading: 'Compare', blockType: 'before_after', data: { beforeMediaId: cover.id, afterMediaId: after.id, beforeAlt: 'Before', afterAlt: 'After', caption: 'Redesign' } });
  await sec({ heading: 'Snippet', blockType: 'code', data: { language: 'js', code: 'const x = 1;' } });
  await sec({ heading: 'Numbers', blockType: 'metrics', data: { items: [{ label: 'Load', value: '1.2 s', source: 'Lighthouse' }] } });
  await admin(request, 'POST', `/api/admin/projects/${p.id}/releases`, { version: '1.0.0', releasedAt: '2026-12-01T10:00:00Z', title: 'First release', visibility: 'PUBLIC_CHANGELOG', featuresAdded: ['Maps'] });
  p = await jd(await admin(request, 'PATCH', `/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version }));
  await admin(request, 'POST', '/api/admin/capabilities', { slug: 'full-stack', name: 'Full-Stack Systems', summary: 'End to end.', evidence: 'Atlas Maps', projectIds: [p.id], position: 1 });
  await admin(request, 'POST', '/api/admin/capabilities', { slug: 'security', name: 'Security Architecture', summary: 'Careful by default.', position: 2 });
  const post = await jd(await admin(request, 'POST', '/api/admin/journal', { slug: 'first-post', title: 'First post', excerpt: 'Notes', body: 'Intro paragraph.\n\n```js\nconsole.log(1)\n```\n\nOutro.', tags: ['notes'] }));
  await admin(request, 'PATCH', `/api/admin/journal/${post.id}`, { isPublished: true, expectedRevision: post.revision });
  await admin(request, 'PUT', '/api/admin/pages/ABOUT', { title: 'About HAMXELL', summary: 'Who is behind this.', body: 'I build things.' });
  await admin(request, 'PUT', '/api/admin/pages/MANIFESTO', { title: 'Manifesto', body: 'Honest status always.\nNo fake percentages.' });
  await admin(request, 'POST', '/api/admin/notifications', { title: 'New changelog is live', severity: 'INFO', display: 'BELL', isActive: true });
  await admin(request, 'POST', '/api/admin/announcements', { caption: 'Try Atlas Maps', description: 'Open data maps', projectId: p.id, isActive: true, displaySeconds: 20 });
  seeded = { projectId: p.id };
  expect(seeded.projectId).toBeTruthy();
});

test('home page has five acts, honest badges, and working capability tabs', async ({ page }) => {
  watch(page); await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Not just a portfolio.' })).toBeVisible();
  for (const name of ['Flagship work', 'What I build', 'The Lab and the way I work', 'Have something to build?']) await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.locator('.flag-card .honesty')).toHaveText('Live working product');
  await expect(page.locator('[data-cap-tab]')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Security Architecture' }).click();
  await expect(page.getByRole('tabpanel', { name: /Security/ }).or(page.locator('[data-cap-panel="security"]'))).toBeVisible();
  await expect(page.locator('[data-cap-panel="full-stack"]')).toBeHidden();
  await page.getByRole('tab', { name: 'Full-Stack Systems' }).click();
  await expect(page.locator('[data-cap-panel="full-stack"] a')).toHaveText('Atlas Maps');
  await expect(page.locator('.manifesto .reveal-line')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Start a conversation' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('capabilities and about pages are CMS-driven; unwritten pages are honest', async ({ page }) => {
  watch(page); await page.goto('/capabilities');
  await expect(page.getByRole('heading', { name: 'Full-Stack Systems' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Atlas Maps/ }).first()).toBeVisible();
  await expect(page.getByText('No public project is linked to this yet.')).toBeVisible();
  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1, name: 'About HAMXELL' })).toBeVisible(); await expect(page.getByText('Honest status always.')).toBeVisible();
});

test('journal lists published posts and renders code blocks safely', async ({ page }) => {
  watch(page); await page.goto('/journal');
  await page.getByRole('link', { name: 'First post' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'First post' })).toBeVisible();
  await expect(page.locator('.code-block code')).toHaveText('console.log(1)');
  await expect(page.locator('[data-reactions]')).toBeVisible();
  expect((await page.request.get('/journal/rss.xml')).headers()['content-type']).toMatch(/rss/);
  expect((await page.request.get('/journal/does-not-exist')).status()).toBe(404);
});

test('project page: case-study blocks, before/after slider, lightbox and reactions', async ({ page }) => {
  watch(page); await page.goto('/projects/atlas-maps');
  await expect(page.locator('.honesty').first()).toHaveText('Live working product');
  await expect(page.locator('.code-block code')).toHaveText('const x = 1;');
  await expect(page.locator('.metrics')).toContainText('Source: Lighthouse');
  const before = page.locator('.ba-before');
  await page.locator('[data-ba-range]').fill('20');
  await expect.poll(() => before.evaluate((n) => getComputedStyle(n).clipPath)).toContain('80%');
  await page.locator('.hero-media img').click();
  await expect(page.locator('#lightbox')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('#lightbox')).toBeHidden();
  const thumb = page.locator('[data-react="THUMBS_UP"]').first();
  await thumb.click(); await expect(thumb).toHaveAttribute('aria-pressed', 'true'); await expect(thumb.locator('[data-count]')).toHaveText('1');
  await page.reload(); await expect(page.locator('[data-react="THUMBS_UP"]').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-react="THUMBS_UP"]').first().click(); await expect(page.locator('[data-react="THUMBS_UP"]').first().locator('[data-count]')).toHaveText('0');
});

test('notification bell, announcement widget and command palette', async ({ page, request }) => {
  watch(page); await page.goto('/projects');
  const pill = page.locator('#notice-count'); await expect(pill).toHaveText('1');
  await page.getByRole('button', { name: 'Notifications' }).click();
  await expect(page.locator('#notices-drawer')).toBeVisible();
  await expect(page.locator('#notices-list')).toContainText('New changelog is live');
  await expect(page.locator('#notices-clear')).toBeVisible();
  await page.locator('#notices-clear').click();
  await expect(page.locator('#notices-list')).toBeEmpty(); await expect(page.locator('#notices-empty')).toBeVisible();
  await expect(pill).toBeHidden(); await page.keyboard.press('Escape');
  const widget = page.locator('#announce'); await expect(widget).toBeVisible({ timeout: 6000 });
  await expect(widget).toContainText('Try Atlas Maps');
  await widget.getByRole('link').click(); await expect(page).toHaveURL(/\/projects\/atlas-maps/);
  await login(request);
  const row = (await jd(await admin(request, 'GET', '/api/admin/announcements')))[0];
  expect(row.impressions).toBeGreaterThanOrEqual(1); expect(row.clicks).toBeGreaterThanOrEqual(1);
  await page.goto('/about'); await page.keyboard.press('Control+k');
  await expect(page.locator('#palette')).toBeVisible();
  await expect(page.locator('#palette-list')).toBeHidden(); await expect(page.locator('#palette-list')).toBeEmpty();
  await expect(page.locator('#palette-input')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('#palette-input').fill('atlas');
  await expect(page.locator('#palette-list')).toBeVisible();
  await expect(page.locator('#palette-input')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#palette-list a', { hasText: 'Atlas Maps' })).toBeVisible();
  await page.keyboard.press('Enter'); await expect(page).toHaveURL(/\/projects\/atlas-maps/);
});

test('project filters show removable chips and the Lab labels experiments honestly', async ({ page }) => {
  watch(page); await page.goto('/projects?featured=true&category=tools');
  await expect(page.getByRole('link', { name: 'Remove filter Featured: true' })).toBeVisible();
  await page.getByRole('link', { name: 'Remove filter Featured: true' }).click(); await expect(page).toHaveURL(/category=tools/); await expect(page).not.toHaveURL(/featured/);
  await page.goto('/lab'); await expect(page.getByRole('note')).toContainText('experiment');
});

test('maintenance mode shows a real 503 page and recovers', async ({ page, request }) => {
  await login(request);
  await admin(request, 'PUT', '/api/admin/settings/site.maintenance', { value: { enabled: true, message: 'Upgrading <b>now</b>' } });
  const res = await page.goto('/projects'); expect(res.status()).toBe(503);
  await expect(page.getByText('Upgrading <b>now</b>')).toBeVisible(); expect((await page.request.get('/api/v1/projects')).status()).toBe(200);
  await admin(request, 'PUT', '/api/admin/settings/site.maintenance', { value: { enabled: false } });
  expect((await page.goto('/projects')).status()).toBe(200);
});

test('site settings drive navigation and motion level', async ({ page, request }) => {
  await login(request);
  await admin(request, 'PUT', '/api/admin/settings/site.navigation', { value: { links: [{ label: 'Work', href: '/projects' }, { label: 'Notes', href: '/journal' }] } });
  await admin(request, 'PUT', '/api/admin/settings/site.motion', { value: { level: 'REDUCED' } });
  await page.goto('/'); await expect(page.locator('#site-nav a.nav-link:not(.nav-restricted)')).toHaveText(['Work', 'Notes']);
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'REDUCED');
  await admin(request, 'PUT', '/api/admin/settings/site.navigation', { value: { links: [{ label: 'Projects', href: '/projects' }, { label: 'Lab', href: '/lab' }, { label: 'Capabilities', href: '/capabilities' }, { label: 'Journal', href: '/journal' }, { label: 'Changelog', href: '/changelog' }, { label: 'About', href: '/about' }, { label: 'Contact', href: '/contact' }] } });
  await admin(request, 'PUT', '/api/admin/settings/site.motion', { value: { level: 'FULL' } });
});

test('mobile: hamburger opens a full-screen menu, nothing overflows @mobile', async ({ page, isMobile }) => {
  watch(page);
  for (const path of ['/', '/projects', '/journal', '/capabilities', '/about', '/projects/atlas-maps']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0);
  }
  test.skip(!isMobile, 'the menu button only exists on phone widths');
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Menu' }); await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click(); await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'Restricted collection' }).last()).toBeVisible();
  await page.keyboard.press('Escape'); await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});
