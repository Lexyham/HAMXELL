import { z } from 'zod';
import { NOTIFICATION_SEVERITY, NOTIFICATION_DISPLAY, REACTION_TARGETS, REACTION_TYPES } from '../constants/enums.js';

const destination = z.string().trim().max(500).refine((u) => (/^\/(?!\/)/.test(u) || /^https:\/\//i.test(u)) && !/[\p{Cc}\\]/u.test(u), 'must be a site path or an https URL');
const when = z.string().datetime({ offset: true }).nullable();
const unwrap = (f) => (f instanceof z.ZodDefault ? f.unwrap() : f);

export const announcementCreateSchema = z.object({
  caption: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).default(''),
  thumbnailMediaId: z.string().uuid().nullable().default(null),
  projectId: z.string().uuid().nullable().default(null),
  destinationUrl: destination.nullable().default(null),
  isActive: z.boolean().default(false),
  priority: z.number().int().min(0).max(100).default(0),
  rotationOrder: z.number().int().min(0).max(1000).default(0),
  displaySeconds: z.number().int().min(3).max(60).default(8),
  maxImpressionsPerSession: z.number().int().min(1).max(20).default(3),
  startsAt: when.default(null),
  expiresAt: when.default(null),
}).strict().superRefine((v, ctx) => {
  if (!!v.projectId === !!v.destinationUrl) ctx.addIssue({ code: 'custom', path: ['projectId'], message: 'set exactly one of projectId or destinationUrl' });
  if (v.startsAt && v.expiresAt && Date.parse(v.expiresAt) <= Date.parse(v.startsAt)) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'must be after startsAt' });
});
export const announcementUpdateSchema = z.object(Object.fromEntries(Object.entries(announcementCreateSchema.shape).map(([k, f]) => [k, unwrap(f).optional()]))).extend({ expectedRevision: z.number().int().positive() }).strict();

export const notificationCreateSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(600).default(''),
  severity: z.enum(NOTIFICATION_SEVERITY).default('INFO'),
  display: z.enum(NOTIFICATION_DISPLAY).default('BELL'),
  destinationUrl: destination.nullable().default(null),
  isActive: z.boolean().default(false),
  isPaused: z.boolean().default(false),
  startsAt: when.default(null),
  expiresAt: when.default(null),
}).strict().superRefine((v, ctx) => {
  if (v.startsAt && v.expiresAt && Date.parse(v.expiresAt) <= Date.parse(v.startsAt)) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'must be after startsAt' });
});
export const notificationUpdateSchema = z.object(Object.fromEntries(Object.entries(notificationCreateSchema.shape).map(([k, f]) => [k, unwrap(f).optional()]))).extend({ expectedRevision: z.number().int().positive() }).strict();

export const visitSchema = z.object({ visitId: z.string().min(8).max(64) }).strict();
export const reactionSchema = z.object({
  targetType: z.enum(REACTION_TARGETS), targetId: z.string().uuid(), reactionType: z.enum(REACTION_TYPES), visitId: z.string().min(8).max(64),
}).strict();
export const reactionQuerySchema = z.object({
  targetType: z.enum(REACTION_TARGETS), targetId: z.string().uuid(), visitId: z.string().min(8).max(64).optional(),
}).strict();
