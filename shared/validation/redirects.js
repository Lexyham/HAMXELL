import { z } from 'zod';

export const REDIRECT_STATUS = [301, 302, 307, 308];
const RESERVED_PREFIXES = ['/api', '/backdoor', '/media', '/_astro'];
const RESERVED_EXACT = ['/robots.txt', '/sitemap.xml'];
const hasBadChar = (s) => /[\s\\]/.test(s) || [...s].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

/** @param {string} raw @returns {string | null} */
export function normalizeFromPath(raw) {
  const p = String(raw ?? '').trim();
  if (!p.startsWith('/') || p.startsWith('//') || hasBadChar(p) || /[?#]/.test(p)) return null;
  const out = p.length > 1 ? p.replace(/\/+$/, '') : p;
  return out === '' ? '/' : out;
}

export const isReservedPath = (p) => p === '/' || RESERVED_EXACT.includes(p) || RESERVED_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`));

/** @param {string} raw @returns {{ kind: 'internal', path: string, value: string } | { kind: 'external', value: string } | null} */
export function parseTarget(raw) {
  const t = String(raw ?? '').trim();
  if (!t || hasBadChar(t)) return null;
  if (t.startsWith('/')) {
    if (t.startsWith('//')) return null;
    const path = normalizeFromPath(t.split(/[?#]/)[0]);
    return path ? { kind: 'internal', path, value: t } : null;
  }
  let u;
  try { u = new URL(t); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return null;
  return { kind: 'external', value: u.toString() };
}

const fromPath = z.string().trim().min(1).max(300).transform((v, ctx) => {
  const n = normalizeFromPath(v);
  if (!n) { ctx.addIssue({ code: 'custom', message: 'Must start with a single "/" and contain no spaces, query string or fragment' }); return z.NEVER; }
  if (isReservedPath(n)) { ctx.addIssue({ code: 'custom', message: 'This path belongs to the platform and cannot be redirected' }); return z.NEVER; }
  return n;
});
const toTarget = z.string().trim().min(1).max(500).transform((v, ctx) => {
  const t = parseTarget(v);
  if (!t) { ctx.addIssue({ code: 'custom', message: 'Must be a site path starting with a single "/" or a full https:// URL' }); return z.NEVER; }
  if (t.kind === 'internal' && isReservedPath(t.path) && t.path !== '/') { ctx.addIssue({ code: 'custom', message: 'Cannot redirect to a platform path' }); return z.NEVER; }
  return t.value;
});

export const redirectCreateSchema = z.object({
  fromPath, toTarget,
  statusCode: z.number().int().refine((n) => REDIRECT_STATUS.includes(n), 'Must be 301, 302, 307 or 308').default(301),
  isActive: z.boolean().default(true),
  note: z.string().trim().max(300).default(''),
}).strict();
export const redirectUpdateSchema = z.object({
  fromPath: fromPath.optional(), toTarget: toTarget.optional(),
  statusCode: z.number().int().refine((n) => REDIRECT_STATUS.includes(n), 'Must be 301, 302, 307 or 308').optional(),
  isActive: z.boolean().optional(), note: z.string().trim().max(300).optional(),
  expectedRevision: z.number().int().positive(),
}).strict();

export const passwordResetRequestSchema = z.object({ email: z.string().trim().email().max(254) }).strict();
export const passwordResetConfirmSchema = z.object({
  token: z.string().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/),
  newPassword: z.string().min(1).max(256),
  totp: z.string().regex(/^(\d{6}|[a-z2-9]{5}-[a-z2-9]{5})$/).optional(),
}).strict();
