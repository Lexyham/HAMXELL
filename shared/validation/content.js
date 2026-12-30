import { z } from 'zod';
import { RELEASE_VISIBILITY, SECTION_KINDS, BLOCK_TYPES } from '../constants/enums.js';

const bullets = z.array(z.string().trim().min(1).max(500)).max(30).default([]);

export const releaseCreateSchema = z.object({
  version: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/, 'letters, digits and . _ + - only'),
  releasedAt: z.string().datetime({ offset: true }),
  title: z.string().trim().min(1).max(160),
  featuresAdded: bullets,
  designChanges: bullets,
  improvements: bullets,
  bugFixes: bullets,
  reason: z.string().trim().max(2000).default(''),
  mediaIds: z.array(z.string().uuid()).max(12).default([]),
  visibility: z.enum(RELEASE_VISIBILITY).default('PROJECT_PAGE'),
}).strict();

const unwrap = (f) => (f instanceof z.ZodDefault ? f.unwrap() : f);
export const releaseUpdateSchema = z.object(
  Object.fromEntries(Object.entries(releaseCreateSchema.shape).map(([k, f]) => [k, unwrap(f).optional()])),
).extend({ expectedRevision: z.number().int().positive() }).strict();

export const sectionCreateSchema = z.object({
  kind: z.enum(SECTION_KINDS).default('OTHER'),
  heading: z.string().trim().min(1).max(120),
  body: z.string().max(20000).default(''),
  blockType: z.enum(BLOCK_TYPES).default('rich_text'),
  data: z.record(z.string(), z.unknown()).default({}),
  isVisible: z.boolean().default(true),
}).strict();

export const sectionUpdateSchema = z.object(
  Object.fromEntries(Object.entries(sectionCreateSchema.shape).map(([k, f]) => [k, unwrap(f).optional()])),
).extend({ expectedRevision: z.number().int().positive() }).strict();

export const sectionOrderSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1).max(100),
}).strict();

export const changelogQuerySchema = z.object({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
}).strict();
export const releaseRestoreSchema = z.object({ expectedRevision: z.number().int().positive() }).strict();
