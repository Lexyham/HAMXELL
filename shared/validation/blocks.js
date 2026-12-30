import { z } from 'zod';

const text = (max = 5000) => z.string().trim().min(1).max(max);
const mediaId = z.string().uuid();
// An address carrying a username or password can disguise where it really leads.
const hasNoCredentials = (u) => { try { const { username, password } = new URL(u); return !username && !password; } catch { return false; } };
const httpsUrl = z.string().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'must be an http or https URL').refine(hasNoCredentials, 'must not contain a username or password');
const optText = (max) => z.string().trim().max(max).default('');

export const BLOCK_SCHEMAS = {
  rich_text: z.object({ text: z.string().max(20000) }).strict(),
  statement: z.object({ text: text(400) }).strict(),
  image: z.object({ mediaId, alt: text(300), caption: optText(300) }).strict(),
  gallery: z.object({ items: z.array(z.object({ mediaId, alt: text(300), caption: optText(300) }).strict()).min(1).max(24) }).strict(),
  video: z.object({ url: httpsUrl.optional(), mediaId: mediaId.optional(), posterMediaId: mediaId.nullable().default(null), caption: optText(300) }).strict()
    .refine((v) => Boolean(v.url) !== Boolean(v.mediaId), { message: 'provide either a video link or an uploaded video', path: ['url'] }),
  audio: z.object({ mediaId, caption: optText(300) }).strict(),
  document: z.object({ mediaId, title: text(160), caption: optText(300) }).strict(),
  model: z.object({ mediaId, alt: text(300), caption: optText(300) }).strict(),
  before_after: z.object({ beforeMediaId: mediaId, afterMediaId: mediaId, beforeAlt: text(300), afterAlt: text(300), caption: optText(300) }).strict(),
  code: z.object({ language: z.string().trim().max(30).regex(/^[a-z0-9+#.-]*$/i).default(''), code: z.string().min(1).max(20000), caption: optText(200) }).strict(),
  metrics: z.object({ items: z.array(z.object({ label: text(80), value: text(60), source: text(200) }).strict()).min(1).max(12) }).strict(),
  timeline: z.object({ items: z.array(z.object({ label: text(80), text: text(600) }).strict()).min(1).max(30) }).strict(),
  quote: z.object({ text: text(800), attribution: optText(120) }).strict(),
  callout: z.object({ tone: z.enum(['note', 'warning', 'success']).default('note'), text: text(1000) }).strict(),
  architecture_diagram: z.object({
    nodes: z.array(z.object({ id: z.string().regex(/^[a-z0-9_-]{1,30}$/), label: text(80) }).strict()).min(1).max(30),
    edges: z.array(z.object({ from: z.string(), to: z.string(), label: optText(80) }).strict()).max(60).default([]),
    caption: optText(300),
  }).strict().superRefine((v, ctx) => {
    const ids = new Set(v.nodes.map((n) => n.id));
    if (ids.size !== v.nodes.length) ctx.addIssue({ code: 'custom', path: ['nodes'], message: 'node ids must be unique' });
    v.edges.forEach((e, i) => { if (!ids.has(e.from) || !ids.has(e.to)) ctx.addIssue({ code: 'custom', path: ['edges', i], message: 'edge references an unknown node' }); });
  }),
  link_list: z.object({ items: z.array(z.object({ label: text(100), url: httpsUrl }).strict()).min(1).max(20) }).strict(),
};

export const BLOCK_SCHEMA_VERSION = 1;

export function validateBlock(type, data) {
  const schema = BLOCK_SCHEMAS[type];
  if (!schema) return { ok: false, issues: [{ path: 'blockType', message: 'unknown block type' }] };
  const r = schema.safeParse(data);
  return r.success ? { ok: true, data: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: ['data', ...i.path].join('.'), message: i.message })) };
}

export function mediaIdsOf(type, data) {
  switch (type) {
    case 'image': return [data.mediaId];
    case 'gallery': return data.items.map((i) => i.mediaId);
    case 'video': return [data.mediaId, data.posterMediaId].filter(Boolean);
    case 'audio': case 'document': case 'model': return [data.mediaId];
    case 'before_after': return [data.beforeMediaId, data.afterMediaId];
    default: return [];
  }
}

// The only way a section grants access to a file: a media field of a valid block. An id that merely appears in text
// (code, captions, labels, links) grants nothing, and neither does a block that cannot be rendered.
export function referencedMediaIds(type, data) {
  const r = validateBlock(type, data);
  return r.ok ? mediaIdsOf(type, r.data).map((id) => id.toLowerCase()) : [];
}

// Media fields that are rendered as pictures.
export function imageIdsOf(type, data) {
  if (type === 'video') return data.posterMediaId ? [data.posterMediaId] : [];
  return ['image', 'gallery', 'before_after'].includes(type) ? mediaIdsOf(type, data) : [];
}

// Stored data is checked on every read, whatever version wrote it, so a bad row can never reach the renderer.
export function upgradeBlock(type, data) {
  const r = validateBlock(type, data);
  return r.ok ? { data: r.data, recovered: false } : { data: { text: '' }, recovered: true, type: 'rich_text' };
}
