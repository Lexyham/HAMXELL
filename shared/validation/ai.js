import { z } from 'zod';
import { AI_ACTIONS } from '../constants/ai.js';

export const aiSuggestSchema = z.object({
  action: z.enum(AI_ACTIONS),
  selection: z.string().max(4000).optional(),
  material: z.string().max(12000).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.action !== 'generate' && !(v.selection ?? '').trim()) ctx.addIssue({ code: 'custom', path: ['selection'], message: 'Select some text first' });
});

export const aiAnalyzeSchema = z.object({
  mediaId: z.string().uuid(),
  frames: z.array(z.string().max(400_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)).min(1).max(6).optional(),
}).strict();

export const aiConfigSchema = z.object({
  geminiKey: z.string().min(10).max(300).optional(),
  openaiKey: z.string().min(10).max(300).optional(),
  geminiModel: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional(),
  openaiModel: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional(),
  primary: z.enum(['gemini', 'openai']).default('gemini'),
}).strict().refine((v) => v.geminiKey || v.openaiKey, { message: 'Provide at least one API key' });
