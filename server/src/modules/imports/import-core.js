import * as cheerio from 'cheerio';

export const IMPORTABLE_FIELDS = ['name', 'summary', 'description', 'externalUrl', 'technologies', 'tags'];
const ARRAY_FIELDS = new Set(['technologies', 'tags']);
const TRACKING = /^(utm_|fbclid$|gclid$|mc_|ref$|ref_src$|igshid$|_hs)/i;

export class ImportInputError extends Error {
  constructor(code, message) { super(message); this.name = 'ImportInputError'; this.code = code; }
}

export function stripTracking(raw) {
  const u = new URL(raw); u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  return u.toString();
}

export function normalizeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new ImportInputError('BAD_URL', 'Invalid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ImportInputError('BAD_URL', 'Only http and https URLs can be imported');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname.replace(/\/+$/, '');
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  return { key: `url:${host}${path}${query}`, host };
}

export function parseGithubUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new ImportInputError('BAD_URL', 'Invalid URL'); }
  if (u.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(u.hostname.toLowerCase())) throw new ImportInputError('HOST_NOT_ALLOWED', 'Only https://github.com repositories can be imported');
  if (u.username || u.password || (u.port && u.port !== '443')) throw new ImportInputError('BAD_URL', 'Invalid repository URL');
  const [owner, repoRaw] = u.pathname.split('/').filter(Boolean);
  const repo = repoRaw?.replace(/\.git$/i, '');
  const ok = (s) => typeof s === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(s) && s !== '.' && s !== '..';
  if (!ok(owner) || !ok(repo)) throw new ImportInputError('BAD_URL', 'Expected https://github.com/<owner>/<repo>');
  return { owner, repo, key: `github:${owner}/${repo}`.toLowerCase(), url: `https://github.com/${owner}/${repo}` };
}

const clean = (v, max) => {
  const s = String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, '').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
const uniqueCI = (list) => { const seen = new Set(); return list.filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };

const NPM = { astro: 'Astro', react: 'React', vue: 'Vue', svelte: 'Svelte', next: 'Next.js', nuxt: 'Nuxt', express: 'Express', hono: 'Hono', fastify: 'Fastify', koa: 'Koa', vite: 'Vite', tailwindcss: 'Tailwind CSS', typescript: 'TypeScript', three: 'Three.js', gsap: 'GSAP', 'drizzle-orm': 'Drizzle ORM', prisma: 'Prisma', '@prisma/client': 'Prisma', pg: 'PostgreSQL', mongoose: 'MongoDB', mongodb: 'MongoDB', 'better-sqlite3': 'SQLite', redis: 'Redis', ioredis: 'Redis', zod: 'Zod', vitest: 'Vitest', jest: 'Jest', '@playwright/test': 'Playwright', playwright: 'Playwright', cheerio: 'Cheerio', electron: 'Electron', 'solid-js': 'Solid', preact: 'Preact', '@angular/core': 'Angular', d3: 'D3', 'socket.io': 'Socket.IO', graphql: 'GraphQL', openai: 'OpenAI API', '@google/generative-ai': 'Gemini API', sharp: 'sharp' };
const PY = { django: 'Django', flask: 'Flask', fastapi: 'FastAPI', numpy: 'NumPy', pandas: 'pandas', torch: 'PyTorch', tensorflow: 'TensorFlow', 'scikit-learn': 'scikit-learn', pytest: 'pytest', sqlalchemy: 'SQLAlchemy', streamlit: 'Streamlit', 'opencv-python': 'OpenCV' };
const CARGO = { tokio: 'Tokio', axum: 'Axum', 'actix-web': 'Actix Web', serde: 'Serde', rocket: 'Rocket', bevy: 'Bevy' };
const GO = { 'gin-gonic/gin': 'Gin', 'labstack/echo': 'Echo', 'gofiber/fiber': 'Fiber', 'gorilla/mux': 'gorilla/mux', 'gorm.io/gorm': 'GORM' };
const GENERATOR = /^(.{2,40}?)(?:\s+v?\d[\w.+-]*)?$/;

export function mdToText(md, maxChars = 5000) {
  const text = String(md ?? '')
    .replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '').replace(/^\s*[-*+]\s+/gm, '').replace(/^\s*>\s?/gm, '').replace(/[*_`]{1,3}/g, '')
    .replace(/^[-=_*]{3,}\s*$/gm, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > maxChars ? text.slice(0, maxChars).replace(/\s+\S*$/, '') + '…' : text;
}

export function extractFromHtml(html, finalUrl) {
  const $ = cheerio.load(String(html).slice(0, 2_000_000));
  const meta = (sel) => clean($(sel).first().attr('content'), 4000);
  const title = meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]') || clean($('title').first().text(), 300);
  const desc = meta('meta[property="og:description"]') || meta('meta[name="description"]') || meta('meta[name="twitter:description"]');
  const evidence = {}; const techs = [];
  const addTech = (name, why) => { if (!techs.includes(name)) { techs.push(name); evidence[name] = why; } };
  const gen = clean($('meta[name="generator"]').first().attr('content'), 60);
  if (gen) { const m = GENERATOR.exec(gen); const name = m?.[1]?.trim(); if (name && /^[A-Za-z][\w .+#-]*$/.test(name)) addTech(name, `meta generator "${gen}"`); }
  const assets = $('script[src], link[href]').map((_, el) => $(el).attr('src') ?? $(el).attr('href') ?? '').get().join('\n');
  if (/\/_astro\//.test(assets)) addTech('Astro', 'asset path /_astro/');
  if (/\/_next\/static\//.test(assets)) addTech('Next.js', 'asset path /_next/static/');
  if (/\/wp-content\/|\/wp-includes\//.test(assets)) addTech('WordPress', 'asset path /wp-content/');
  if (/cdn\.shopify\.com/.test(assets)) addTech('Shopify', 'asset host cdn.shopify.com');
  let canonical = null;
  try { const c = new URL($('link[rel="canonical"]').first().attr('href') ?? '', finalUrl); if (/^https?:$/.test(c.protocol) && c.hostname.replace(/^www\./, '') === new URL(finalUrl).hostname.replace(/^www\./, '')) canonical = c.toString(); } catch { }
  const keywords = uniqueCI(meta('meta[name="keywords"]').split(',').map((k) => clean(k, 40)).filter(Boolean)).slice(0, 10);
  const fields = {};
  if (title) fields.name = clean(title, 120);
  if (desc) { fields.summary = clean(desc, 400); if (desc.length > 400) fields.description = clean(desc, 4000); }
  fields.externalUrl = stripTracking(canonical ?? finalUrl);
  if (keywords.length) fields.tags = keywords;
  if (techs.length) fields.technologies = techs;
  return { fields, evidence: { technologies: evidence } };
}

const tomlString = (src, key) => { const m = new RegExp(`^\\s*${key}\\s*=\\s*"([^"\\n]*)"`, 'm').exec(src); return m?.[1] ?? null; };
const tomlSectionKeys = (src, section) => {
  const m = new RegExp(`^\\[${section.replace(/[.[\]]/g, '\\$&')}\\]\\s*$([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, 'm').exec(src);
  return m ? [...m[1].matchAll(/^\s*([A-Za-z0-9_.-]+)\s*=/gm)].map((x) => x[1]) : [];
};

export function extractFromFiles(files) {
  const evidence = {}; const techs = []; const fields = {}; let manifestName = null;
  const addTech = (name, why) => { if (!techs.includes(name)) { techs.push(name); evidence[name] = why; } };
  const readme = Object.entries(files).find(([p]) => /^readme(\.(md|markdown|txt))?$/i.test(p))?.[1];
  let readmeTitle = null; let readmeBody = '';
  if (readme) {
    const h1 = /^\s*#\s+(.+)$/m.exec(readme); readmeTitle = h1 ? clean(mdToText(h1[1], 200), 120) : null;
    const after = h1 ? readme.slice(h1.index + h1[0].length) : readme;
    readmeBody = mdToText(after, 5000);
  }
  let pkg = null;
  if (files['package.json']) {
    try { pkg = JSON.parse(files['package.json']); } catch { throw new ImportInputError('BAD_MANIFEST', 'package.json is not valid JSON'); }
    if (pkg && typeof pkg === 'object') {
      manifestName = typeof pkg.name === 'string' ? pkg.name.replace(/^@[^/]+\//, '') : null;
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      for (const [dep, label] of Object.entries(NPM)) if (Object.prototype.hasOwnProperty.call(deps, dep)) addTech(label, `package.json dependency "${dep}"`);
      if (typeof pkg.description === 'string') fields.summary = clean(pkg.description, 400);
      if (typeof pkg.homepage === 'string' && /^https:\/\//i.test(pkg.homepage)) fields.externalUrl = clean(pkg.homepage, 500);
      if (Array.isArray(pkg.keywords)) fields.tags = uniqueCI(pkg.keywords.filter((k) => typeof k === 'string').map((k) => clean(k, 40)).filter(Boolean)).slice(0, 10);
    }
  }
  if (files['pyproject.toml']) {
    const src = files['pyproject.toml']; manifestName = manifestName ?? tomlString(src, 'name');
    const d = tomlString(src, 'description'); if (d && !fields.summary) fields.summary = clean(d, 400);
    addTech('Python', 'pyproject.toml present');
    const depsBlock = /^dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(src)?.[1] ?? '';
    const names = [...depsBlock.matchAll(/"([A-Za-z0-9_.-]+)/g)].map((m) => m[1].toLowerCase()).concat(tomlSectionKeys(src, 'tool.poetry.dependencies').map((k) => k.toLowerCase()));
    for (const n of names) if (PY[n]) addTech(PY[n], `pyproject.toml dependency "${n}"`);
  }
  if (files['Cargo.toml']) {
    const src = files['Cargo.toml']; manifestName = manifestName ?? tomlString(src, 'name');
    const d = tomlString(src, 'description'); if (d && !fields.summary) fields.summary = clean(d, 400);
    addTech('Rust', 'Cargo.toml present');
    for (const k of tomlSectionKeys(src, 'dependencies')) if (CARGO[k]) addTech(CARGO[k], `Cargo.toml dependency "${k}"`);
  }
  if (files['go.mod']) {
    const src = files['go.mod']; const mod = /^module\s+(\S+)/m.exec(src)?.[1];
    if (mod) manifestName = manifestName ?? mod.split('/').pop();
    addTech('Go', 'go.mod present');
    for (const [path, label] of Object.entries(GO)) if (src.includes(path)) addTech(label, `go.mod requires ${path}`);
  }
  if (pkg && (pkg.dependencies?.typescript || pkg.devDependencies?.typescript) === undefined && files['tsconfig.json']) addTech('TypeScript', 'tsconfig.json present');
  const name = readmeTitle || (manifestName ? clean(manifestName, 120) : null);
  if (name) fields.name = name;
  if (!fields.summary && readmeBody) fields.summary = clean(readmeBody.split(/\n\n/)[0], 400);
  if (readmeBody) fields.description = readmeBody;
  if (techs.length) fields.technologies = techs;
  return { fields, manifestName, evidence: { technologies: evidence } };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export function buildDiff({ current, lastSnapshot = {}, proposed }) {
  const out = [];
  for (const field of IMPORTABLE_FIELDS) {
    if (!(field in proposed)) continue;
    const oldValue = current?.[field] ?? (ARRAY_FIELDS.has(field) ? [] : null);
    let proposedValue = proposed[field];
    if (ARRAY_FIELDS.has(field)) proposedValue = uniqueCI([...(oldValue ?? []), ...proposedValue]);
    if (current && same(oldValue, proposedValue)) continue;
    let manuallyEdited = false;
    if (current && !ARRAY_FIELDS.has(field)) manuallyEdited = field in lastSnapshot ? !same(oldValue, lastSnapshot[field]) : !isEmpty(oldValue);
    out.push({ field, oldValue, proposedValue, manuallyEdited, recommended: !manuallyEdited, additive: ARRAY_FIELDS.has(field) });
  }
  return out;
}

export const slugify = (name) => String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72).replace(/-+$/g, '') || 'imported-project';
