import { router } from '../../core/router.js';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function seoRoutes({ projects, config, cms }) {
  const r = router();
  r.get('/robots.txt', (c) => c.text(['User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /backdoor', 'Disallow: /preview/', 'Disallow: /restricted', '', `Sitemap: ${config.PUBLIC_ORIGIN}/sitemap.xml`, ''].join('\n'), 200, { 'Cache-Control': 'public, max-age=3600' }));
  r.get('/sitemap.xml', async (c) => {
    const entries = await projects.sitemapEntries();
    const posts = cms ? await cms.journalFeed(200) : [];
    const urls = [{ loc: '/' }, { loc: '/projects' }, { loc: '/lab' }, { loc: '/capabilities' }, { loc: '/journal' }, { loc: '/about' }, { loc: '/changelog' }, { loc: '/contact' }, { loc: '/privacy' }, { loc: '/terms' }, ...posts.map((j) => ({ loc: `/journal/${encodeURIComponent(j.slug)}`, lastmod: j.publishedAt })), ...entries.map((e) => ({ loc: `/projects/${encodeURIComponent(e.slug)}`, lastmod: e.updatedAt }))];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(config.PUBLIC_ORIGIN + u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
    return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  });
  return r;
}
