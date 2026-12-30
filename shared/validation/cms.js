import { z } from 'zod';
import { slugSchema } from './project.js';
import { THEME_MODES } from './theme.js';
import { MOTION_LEVELS, EMAIL_PROVIDERS, PUBLICATION } from '../constants/enums.js';

export const PAGE_KEYS = ['ABOUT', 'MANIFESTO', 'COLLABORATION'];
const unwrap = (f) => (f instanceof z.ZodDefault ? f.unwrap() : f);
const partial = (schema) => z.object(Object.fromEntries(Object.entries(schema.shape).map(([k, f]) => [k, unwrap(f).optional()])));

export const journalCreateSchema = z.object({
  slug: slugSchema,
  title: z.string().trim().min(1).max(160),
  excerpt: z.string().trim().max(300).default(''),
  body: z.string().max(100_000).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  relatedProjectIds: z.array(z.string().uuid()).max(6).default([]),
  // publicationStatus wins when both are sent. isPublished is kept for existing API clients.
  publicationStatus: z.enum(PUBLICATION).optional(),
  isPublished: z.boolean().default(false),
}).strict();
export const journalUpdateSchema = partial(journalCreateSchema).extend({ expectedRevision: z.number().int().positive() }).strict();
export const journalQuerySchema = z.object({ cursor: z.string().max(400).optional(), limit: z.coerce.number().int().min(1).max(50).optional(), tag: z.string().max(40).optional() }).strict();

export const journalAdminQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PUBLICATION).optional().or(z.literal('').transform(() => undefined)),
  sort: z.enum(['updated', 'published', 'title']).default('updated'),
}).strict();

export const pageSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(400).default(''),
  body: z.string().max(50_000).default(''),
  isPublished: z.boolean().default(true),
  expectedRevision: z.number().int().positive().optional(),
}).strict();
export const pageKeySchema = z.object({ key: z.enum(PAGE_KEYS) }).strict();
export const revisionRestoreSchema = z.object({ expectedRevision: z.number().int().positive() }).strict();

export const capabilityCreateSchema = z.object({
  slug: slugSchema,
  name: z.string().trim().min(1).max(80),
  summary: z.string().trim().max(400).default(''),
  evidence: z.string().trim().max(1000).default(''),
  projectIds: z.array(z.string().uuid()).max(12).default([]),
  position: z.number().int().min(0).max(1000).default(0),
  isVisible: z.boolean().default(true),
}).strict();
export const capabilityUpdateSchema = partial(capabilityCreateSchema).extend({ expectedRevision: z.number().int().positive() }).strict();

const path = z.string().trim().max(200).regex(/^\/(?!\/)[\w\-./?=&%#]*$/, 'must be a site path');
const https = z.string().trim().url().max(300).refine((u) => u.startsWith('https://'), 'must be https');
const theme = z.enum(THEME_MODES);
export const SETTING_SCHEMAS = {
  'site.theme': theme,
  'site.identity': z.object({ title: z.string().trim().min(1).max(80), description: z.string().trim().max(300).default(''), contactEmail: z.string().trim().email().max(254).nullable().default(null),
    footerText: z.string().trim().max(300).default(''), socialLinks: z.array(z.object({ label: z.string().trim().min(1).max(40), url: https }).strict()).max(8).default([]),
    footerLinks: z.array(z.object({ label: z.string().trim().min(1).max(30), href: path }).strict()).max(10).default([{ label: 'Privacy', href: '/privacy' }, { label: 'Terms', href: '/terms' }, { label: 'Journal RSS', href: '/journal/rss.xml' }]) }).strict(),
  'site.navigation': z.object({ links: z.array(z.object({ label: z.string().trim().min(1).max(30), href: path }).strict()).max(8) }).strict(),
  'site.home': z.object({
    heroEyebrow: z.string().trim().max(60).default('HAMXELL'),
    heroTitle: z.string().trim().min(1).max(100).default('Not just a portfolio.'),
    heroBody: z.string().trim().max(300).default('A living showcase of software, tools and experiments, each shown with its honest status.'),
    heroImageMediaId: z.string().uuid().nullable().default(null),
    heroImageAlt: z.string().trim().max(160).default('HAMXELL featured visual'),
    primaryActionLabel: z.string().trim().min(1).max(40).default('Explore projects'),
    primaryActionHref: path.default('/projects'),
    secondaryActionLabel: z.string().trim().min(1).max(40).default('Visit the lab'),
    secondaryActionHref: path.default('/lab'),
    sections: z.array(z.object({ id: z.enum(['flagship', 'capabilities', 'lab', 'contact']), visible: z.boolean() }).strict()).length(4)
    .refine((s) => new Set(s.map((x) => x.id)).size === s.length, 'Each section must appear once')
    .refine((s) => s.some((x) => x.visible), 'Keep at least one section visible') }).strict(),
  'site.motion': z.object({ level: z.enum(MOTION_LEVELS) }).strict(),
  'site.maintenance': z.object({ enabled: z.boolean(), message: z.string().trim().max(300).default('HAMXELL is upgrading — back shortly.') }).strict(),
  'site.seo': z.object({ titleSuffix: z.string().trim().max(40).default(''), defaultDescription: z.string().trim().max(300).default(''), defaultOgImageMediaId: z.string().uuid().nullable().default(null), faviconMediaId: z.string().uuid().nullable().default(null) }).strict(),
};
export const SETTING_KEYS = Object.keys(SETTING_SCHEMAS);
export const settingKeySchema = z.object({ key: z.enum(SETTING_KEYS) }).strict();
// Every setting is an object except the theme, which is a mode word; SETTING_SCHEMAS then checks it per key.
export const settingWriteSchema = z.object({ value: z.union([z.record(z.string(), z.unknown()), z.enum(THEME_MODES)]) }).strict();
export const settingPreviewSchema = z.object({ settings: z.record(z.string(), z.unknown()) }).strict();
export const settingRollbackSchema = z.object({ snapshotId: z.string().uuid() }).strict();

export const emailProviderSchema = z.object({
  provider: z.enum(EMAIL_PROVIDERS),
  fromEmail: z.string().trim().email().max(254),
  fromName: z.string().trim().max(80).default('HAMXELL'),
  apiKey: z.string().min(8).max(300),
  domain: z.string().trim().max(200).regex(/^[a-z0-9.-]+$/i).optional(),
  accountId: z.string().trim().regex(/^[a-f0-9]{32}$/i, '32-character Cloudflare account ID').optional(),
  host: z.string().trim().toLowerCase().max(253).regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/, 'host name only').optional(),
  port: z.union([z.literal(25), z.literal(465), z.literal(587), z.literal(2525)]).optional(),
  username: z.string().min(1).max(254).optional(),
}).strict().superRefine((v, ctx) => {
  const need = { MAILGUN: ['domain'], CLOUDFLARE: ['accountId'], SMTP: ['host', 'port', 'username'] }[v.provider] ?? [];
  for (const k of need) if (!v[k]) ctx.addIssue({ code: 'custom', path: [k], message: `required for ${v.provider}` });
});
export const githubTokenSchema = z.object({ token: z.string().min(8).max(300) }).strict();

const header = z.string().trim().min(1).max(200).refine((v) => !/[\r\n]/.test(v), 'must be a single line');
export const replySchema = z.object({ subject: header, body: z.string().trim().min(1).max(10_000) }).strict();
export const templateSchema = z.object({ name: z.string().trim().min(1).max(80), subject: header, body: z.string().trim().min(1).max(10_000) }).strict();
export const templateUpdateSchema = partial(templateSchema).extend({ expectedRevision: z.number().int().positive() }).strict();
export const reportQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), preset: z.enum(['today', '7d', '30d']).optional(), compare: z.enum(['true', 'false']).optional(),
}).strict();
