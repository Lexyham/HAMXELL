const base = () => process.env.INTERNAL_API_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 4321}`;

export async function api(path, request) {
  if (import.meta.env.DEV) return { status: 503, body: null };
  const headers = { accept: 'application/json' };
  const cookie = request?.headers.get('cookie');
  if (cookie) headers.cookie = cookie;
  try {
    const r = await fetch(base() + path, { headers });
    return { status: r.status, body: await r.json().catch(() => null) };
  } catch { return { status: 503, body: null }; }
}

export const DEFAULT_NEXT = '/restricted/projects';
const NEXT_PATTERN = /^\/(?:projects|restricted|journal)(?:[/?][\w\-./?=&%]*)?$/;
export const safeNext = (value) => (typeof value === 'string' && !value.includes('//') && NEXT_PATTERN.test(value) ? value : DEFAULT_NEXT);
export const gateUrl = (next) => `/restricted?next=${encodeURIComponent(next)}`;

export const STATUS = {
  CONCEPT: ['Concept', 'Idea or early planning only'],
  PROTOTYPE: ['Prototype', 'Early working proof of concept, not a finished product'],
  IN_DEVELOPMENT: ['In development', 'Actively being built, not yet released'],
  LIVE: ['Live', 'Launched and accessible'],
  MAINTAINED: ['Maintained', 'Live and receiving ongoing support'],
  RETIRED: ['Retired', 'Discontinued, kept for reference'],
  ARCHIVED: ['Archived', 'Shelved'],
};

export const TYPE_LABEL = { OPEN_SOURCE: 'Open source', COMMERCIAL: 'Commercial product', CLIENT_WORK: 'Client work', API: 'API', INTERNAL_TOOL: 'Internal tool', EXPERIMENT: 'Experiment' };
export const DEMO_LABEL = {
  LIVE_WORKING_PRODUCT: 'Live working product', CONTROLLED_PREVIEW: 'Controlled preview', VIDEO_WALKTHROUGH: 'Video walkthrough', VISUAL_MOCKUP: 'Visual mockup',
};

export const SITE_DEFAULTS = {
  identity: { title: 'HAMXELL', description: 'HAMXELL is a living showcase of software, tools and experiments.', contactEmail: null, footerText: '', socialLinks: [], footerLinks: [{ label: 'Privacy', href: '/privacy' }, { label: 'Terms', href: '/terms' }, { label: 'Journal RSS', href: '/journal/rss.xml' }] },
  navigation: { links: [['/projects', 'Projects'], ['/lab', 'Lab'], ['/capabilities', 'Capabilities'], ['/journal', 'Journal'], ['/changelog', 'Changelog'], ['/about', 'About'], ['/contact', 'Contact']].map(([href, label]) => ({ href, label })) },
  home: { heroEyebrow: 'HAMXELL', heroTitle: 'Not just a portfolio.', heroBody: 'A living showcase of software, tools and experiments, each shown with its honest status.', heroImageMediaId: null, heroImageAlt: 'HAMXELL featured visual', primaryActionLabel: 'Explore projects', primaryActionHref: '/projects', secondaryActionLabel: 'Visit the lab', secondaryActionHref: '/lab', sections: ['flagship', 'capabilities', 'lab', 'contact'].map((id) => ({ id, visible: true })) },
  motion: { level: 'FULL' }, maintenance: { enabled: false, message: '' }, seo: { titleSuffix: '', defaultDescription: '', defaultOgImageMediaId: null, faviconMediaId: null },
};

export async function loadSite(request, previewToken = null) {
  const path = previewToken ? `/api/v1/preview/site?token=${encodeURIComponent(previewToken)}` : '/api/v1/site';
  const { status, body } = await api(path, request);
  if (previewToken && (status !== 200 || !body?.data)) throw new Error('This website preview has expired or is not authorized.');
  return status === 200 && body?.data ? { ...SITE_DEFAULTS, ...body.data } : SITE_DEFAULTS;
}

export const srcset = (url) => (url && /^\/media\/[0-9a-f-]{36}$/.test(url) ? [480, 960, 1600].map((w) => `${url}?w=${w} ${w}w`).join(', ') : undefined);

export const proseBlocks = (text = '') => {
  const out = []; const re = /```([\w+#.-]*)\n([\s\S]*?)```/g; let last = 0; let m;
  const paras = (t) => t.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).forEach((x) => out.push({ type: 'p', text: x }));
  while ((m = re.exec(text))) { paras(text.slice(last, m.index)); out.push({ type: 'code', lang: m[1], text: m[2].replace(/\n$/, '') }); last = re.lastIndex; }
  paras(text.slice(last));
  return out;
};

export const formatDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

export async function recentUpdates(request, n = 3) {
  const r = await api('/api/v1/changelog?limit=10', request);
  return (r.body?.data?.items ?? []).slice(0, n);
}
