import { z } from 'zod';
import { LIFECYCLE, PUBLICATION, LAYOUTS, PROJECT_TYPES, DEMO_CLASSES } from '../constants/enums.js';

// A public domain name: no wildcard, port, IP address or localhost.
export const EMBED_HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const slugSchema = z.string().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and hyphens only');

export const projectCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: slugSchema,
  summary: z.string().trim().max(400).default(''),
  description: z.string().max(20000).default(''),
  lifecycleStatus: z.enum(LIFECYCLE).default('CONCEPT'),
  publicationStatus: z.enum(PUBLICATION).default('DRAFT'),
  layout: z.enum(LAYOUTS).default('CASE_STUDY'),
  projectType: z.enum(PROJECT_TYPES).default('OTHER'),
  isExperimental: z.boolean().default(false),
  isFeatured: z.boolean().default(false),
  category: z.string().trim().max(60).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  technologies: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  keywords: z.array(z.string().trim().min(1).max(40).refine((v) => !v.includes('\u0000'), 'invalid character')).max(30).default([]),
  coverMediaId: z.string().uuid().nullable().default(null),
  externalUrl: z.string().url().max(500).nullable().default(null),
  embedUrl: z.string().url().max(500).regex(/^https:\/\/[^@]+$/, 'Use an https address without a username').nullable().default(null),
  embedDomains: z.array(z.string().regex(EMBED_HOST, 'Use a plain domain such as demo.example.com')).max(5).default([]),
  demoClass: z.enum(DEMO_CLASSES).nullable().default(null),
  ogTitle: z.string().trim().max(120).nullable().default(null),
  ogDescription: z.string().trim().max(300).nullable().default(null),
  ogImageMediaId: z.string().uuid().nullable().default(null),
}).strict();

const unwrapDefault = (f) => (f instanceof z.ZodDefault ? f.unwrap() : f);
export const projectUpdateSchema = z.object(
  Object.fromEntries(Object.entries(projectCreateSchema.shape).map(([k, f]) => [k, unwrapDefault(f).optional()])),
).extend({ expectedVersion: z.number().int().positive() }).strict();

export const inquirySchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  message: z.string().trim().min(10).max(5000),
  requirements: z.string().trim().max(3000).default(''),
  projectId: z.string().uuid().nullable().default(null),
  starredProjectIds: z.array(z.string().uuid()).max(3).default([]),
  source: z.string().trim().max(60).default('project-drawer'),
  website: z.string().max(500).optional(),
  turnstileToken: z.string().max(2048).optional(),
}).strict();

export const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
  totp: z.string().regex(/^(\d{6}|[a-z2-9]{5}-[a-z2-9]{5})$/).optional(),
}).strict();

export const graduateSchema = z.object({
  lifecycleStatus: z.enum(LIFECYCLE).refine((v) => v !== 'ARCHIVED' && v !== 'CONCEPT', 'must be a real engineering state'),
  layout: z.enum(LAYOUTS).optional(),
  expectedVersion: z.number().int().positive(),
}).strict();

export const rollbackSchema = z.object({ expectedVersion: z.number().int().positive() }).strict();
export const featuredOrderSchema = z.object({ orderedIds: z.array(z.string().uuid()).min(1).max(500) }).strict();
export const relatedSchema = z.object({ relatedIds: z.array(z.string().uuid()).max(6) }).strict();
