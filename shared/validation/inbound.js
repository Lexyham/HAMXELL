import { z } from 'zod';

const header = z.string().trim().min(1).max(200).refine((v) => !/[\r\n]/.test(v), 'must be a single line');
export const inboundConfigSchema = z.object({
  provider: z.enum(['MAILGUN', 'SIGNED_JSON']),
  address: z.string().trim().toLowerCase().email().max(254),
  signingKey: z.string().min(24).max(300),
}).strict();
export const followUpSchema = z.object({ subject: header, body: z.string().trim().min(1).max(10_000), sendAt: z.string().datetime({ offset: true }) }).strict();
export const suppressionSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
