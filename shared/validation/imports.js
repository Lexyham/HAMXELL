import { z } from 'zod';
import { slugSchema } from './project.js';

export const IMPORT_FIELD_NAMES = ['name', 'summary', 'description', 'externalUrl', 'technologies', 'tags'];

export const urlImportSchema = z.object({ url: z.string().trim().url().max(2000) }).strict();
export const applyImportSchema = z.object({
  fields: z.array(z.enum(IMPORT_FIELD_NAMES)).min(1).max(IMPORT_FIELD_NAMES.length),
  overrideManual: z.array(z.enum(IMPORT_FIELD_NAMES)).max(IMPORT_FIELD_NAMES.length).default([]),
  slug: slugSchema.optional(),
}).strict();
export const archiveQuerySchema = z.object({ filename: z.string().max(200).optional() }).strict();
