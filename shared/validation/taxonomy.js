import { z } from 'zod';

export const TAXONOMY_KINDS = ['categories', 'tags', 'technologies'];

/** @param {string} text @returns {string} Mirrors the database function hx_slugify. */
export function slugifyName(text) {
  const s = String(text ?? '').trim().toLowerCase().replace(/\+/g, ' plus ').replace(/#/g, ' sharp ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s;
}

const name = z.string().trim().min(1).max(60).refine((v) => ![...v].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127), 'No control characters');
const description = z.string().trim().max(300);

export const taxonomyCreateSchema = z.object({ name, description: description.default('') }).strict();
export const taxonomyUpdateSchema = z.object({
  name: name.optional(), description: description.optional(), expectedRevision: z.number().int().positive(),
}).strict();
export const taxonomyMergeSchema = z.object({ intoId: z.string().uuid() }).strict();
