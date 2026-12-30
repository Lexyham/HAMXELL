import { bodyLimit } from 'hono/body-limit';
import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { aiSuggestSchema, aiConfigSchema, aiAnalyzeSchema } from '../../../../shared/validation/ai.js';
import { rateLimit } from '../../middleware/security.js';

export function aiRoutes({ ai }) {
  const r = router(); const actor = (c) => c.get('auth').user.id;
  const suggestLimit = rateLimit({ name: 'ai-suggest', limit: 30, windowMs: 10 * 60_000 });
  const secretLimit = rateLimit({ name: 'secret-write', limit: 10, windowMs: 15 * 60_000 });
  r.get('/ai/status', async (c) => c.json({ data: await ai.status() }));
  r.put('/settings/integrations/ai', secretLimit, async (c) => c.json({ data: await ai.configure(parse(aiConfigSchema, await readJson(c)), actor(c)) }));
  r.delete('/settings/integrations/ai', async (c) => { await ai.clear(actor(c)); return c.body(null, 204); });
  r.post('/projects/:id/ai/suggest', suggestLimit, async (c) => c.json({ data: await ai.suggest(uuidParam(c), parse(aiSuggestSchema, await readJson(c)), actor(c)) }));
  r.post('/projects/:id/ai/analyze', bodyLimit({ maxSize: 3 * 1024 * 1024, onError: (c) => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Frames are too large', details: [] } }, 413) }), suggestLimit,
    async (c) => c.json({ data: await ai.analyze(uuidParam(c), parse(aiAnalyzeSchema, await readJson(c)), actor(c)) }));
  return r;
}
