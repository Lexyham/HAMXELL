import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { bodyLimit } from 'hono/body-limit';
import { urlImportSchema, applyImportSchema, archiveQuerySchema } from '../../../../shared/validation/imports.js';
import { DEFAULT_LIMITS } from '../../core/archive.js';
import { rateLimit } from '../../middleware/security.js';

export function importRoutes({ imports }) {
  const r = router(); const actor = (c) => c.get('auth').user.id;
  const limiter = rateLimit({ name: 'import', limit: 20, windowMs: 10 * 60_000 });
  r.get('/imports', async (c) => c.json({ data: await imports.list() }));
  r.get('/imports/:id', async (c) => c.json({ data: await imports.get(uuidParam(c)) }));
  r.post('/imports/url', limiter, async (c) => c.json({ data: await imports.startUrl(parse(urlImportSchema, await readJson(c)).url, actor(c)) }, 201));
  r.post('/imports/git', limiter, async (c) => c.json({ data: await imports.startGit(parse(urlImportSchema, await readJson(c)).url, actor(c)) }, 201));
  r.post('/imports/archive', limiter, bodyLimit({ maxSize: DEFAULT_LIMITS.maxArchiveBytes, onError: (c) => c.json({ error: { code: 'FILE_TOO_LARGE', message: 'Archive too large', details: [] } }, 413) }), async (c) => {
    const q = parse(archiveQuerySchema, c.req.query());
    return c.json({ data: await imports.startArchive(Buffer.from(await c.req.arrayBuffer()), { filename: q.filename }, actor(c)) }, 201);
  });
  r.post('/imports/:id/apply', async (c) => c.json({ data: await imports.apply(uuidParam(c), parse(applyImportSchema, await readJson(c)), actor(c)) }));
  r.post('/imports/:id/reject', async (c) => c.json({ data: await imports.reject(uuidParam(c), actor(c)) }));
  r.get('/projects/:id/sources', async (c) => c.json({ data: await imports.sourcesFor(uuidParam(c)) }));
  return r;
}
