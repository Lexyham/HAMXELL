import { z } from 'zod';
import { INQUIRY_STATUS, PROJECT_TYPES } from '../constants/enums.js';
import { VAULT_ENVS } from './vault.js';

const text = (max) => z.string().max(max);
// PostgreSQL rejects NUL, so refuse it here instead of failing inside the query.
const searchText = (max) => text(max).refine((v) => !v.includes('\u0000'), 'invalid character').transform((v) => v.trim());

export const totpConfirmSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'six digits') }).strict();
export const passwordConfirmSchema = z.object({ password: text(256).min(1) }).strict();
export const changePasswordSchema = z.object({ currentPassword: text(256).min(1), newPassword: text(256).min(1) }).strict();

export const inquiryListQuerySchema = z.object({
  status: z.enum(INQUIRY_STATUS).optional(),
  q: text(120).optional(),
  projectId: z.string().uuid().optional(),
  followUp: z.literal('due').optional(),
});
export const inquiryUpdateSchema = z.object({
  status: z.enum(INQUIRY_STATUS).optional(),
  followUpAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict();
export const inquiryNoteSchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
export const inquiryRepliedSchema = z.object({ channel: z.string().trim().min(1).max(40).optional() }).strict();

export const vaultNoteListQuerySchema = z.object({
  q: text(120).optional(),
  projectId: z.string().uuid().optional(),
  environment: z.enum(VAULT_ENVS).optional(),
});
export const expiringQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

export const mediaUploadQuerySchema = z.object({ alt: text(300).default(''), name: text(200).default('') });
export const directUploadStartSchema = z.object({
  kind: z.enum(['VIDEO', 'AUDIO', 'DOCUMENT', 'MODEL']),
  filename: z.string().trim().min(1).max(200),
  size: z.number().int().min(1),
  alt: text(300).default(''),
}).strict();
export const directUploadCompleteSchema = z.object({
  parts: z.array(z.object({ partNumber: z.number().int().min(1).max(10000), etag: z.string().min(1).max(200) }).strict()).min(1).max(10000),
}).strict();

export const publicProjectListQuerySchema = z.object({
  q: searchText(80).optional(),
  keyword: searchText(80).optional(),
  category: searchText(60).optional(),
  tech: searchText(40).optional(),
  lifecycle: z.string().max(20).optional(),
  type: z.enum(PROJECT_TYPES).optional(),
  experimental: z.enum(['true', 'false']).optional(),
  featured: z.enum(['true']).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  sort: z.enum(['newest', 'updated', 'alpha', 'popular', 'featured']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: text(300).optional(),
});

const count = z.number().int().nonnegative();
// Contract for the dashboard figures added to GET /api/admin/dashboard.
export const dashboardResponseSchema = z.object({
  projects: z.object({ total: count, byPublication: z.record(z.string(), count), byLifecycle: z.record(z.string(), count) }),
  releases: z.object({ windowDays: count, count, recent: z.array(z.object({ id: z.string().uuid(), projectId: z.string().uuid(), projectName: z.string(), version: z.string(), title: z.string(), releasedAt: z.string().datetime() }).strict()).max(5) }),
  announcements: z.object({ activeCount: count, active: z.array(z.object({ id: z.string().uuid(), caption: z.string(), expiresAt: z.string().datetime().nullable() }).strict()).max(5) }),
  notifications: z.object({ recent: z.array(z.object({ id: z.string().uuid(), title: z.string(), severity: z.string(), state: z.enum(['LIVE', 'PAUSED', 'SCHEDULED', 'EXPIRED', 'OFF']), createdAt: z.string().datetime() }).strict()).max(5) }),
});

export const previewQuerySchema = z.object({ exp: z.string().regex(/^\d{1,15}$/), sig: z.string().min(10).max(200) });

export const slugParamSchema = z.object({ slug: z.string().min(1).max(80) });
export const uuidParamSchema = z.string().uuid();

export const restrictedAccessSchema = z.object({
  responsibility: z.literal(true),
  risksRead: z.literal(true),
  ageDeclaration: z.literal(true),
  next: z.string().max(300).optional(),
  visitId: z.string().min(8).max(64).optional(),
}).strict();

export const compareQuerySchema = z.object({
  ids: z.string().max(200).transform((s) => [...new Set(s.split(','))]).pipe(z.array(z.string().uuid()).min(2).max(3)),
}).strict();
