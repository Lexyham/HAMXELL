import { z } from 'zod';
export const VAULT_ENVS = ['DEV', 'TEST', 'PROD'];
export const pinSchema = z.string().regex(/^\d{6,12}$/, 'PIN must be 6 to 12 digits');
const tags = z.array(z.string().trim().min(1).max(40)).max(20);

export const secretCreateSchema = z.object({
  label: z.string().trim().min(1).max(120),
  environment: z.enum(VAULT_ENVS).default('DEV'),
  value: z.string().min(1).max(20000),
  expiresAt: z.string().datetime().nullable().default(null),
}).strict();
export const secretUpdateSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  environment: z.enum(VAULT_ENVS).optional(),
  value: z.string().min(1).max(20000).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
}).strict();

export const noteCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(100_000).default(''),
  projectId: z.string().uuid().nullable().default(null),
  tags: tags.default([]),
  secrets: z.array(secretCreateSchema).max(50).default([]),
}).strict();
export const noteUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().max(100_000).optional(),
  projectId: z.string().uuid().nullable().optional(),
  tags: tags.optional(),
  expectedVersion: z.number().int().positive(),
}).strict();
