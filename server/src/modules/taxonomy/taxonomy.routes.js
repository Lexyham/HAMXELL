import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { taxonomyCreateSchema, taxonomyUpdateSchema, taxonomyMergeSchema, TAXONOMY_KINDS } from '../../../../shared/validation/taxonomy.js';
import { AppError } from '../../core/errors.js';

const kindOf = (c) => { const k = c.req.param('kind'); if (!TAXONOMY_KINDS.includes(k)) throw new AppError(404, 'NOT_FOUND', 'Unknown taxonomy'); return k; };

export function taxonomyRoutes({ taxonomy }) {
  const r = router();
  const actor = (c) => c.get('auth').user.id;
  r.get('/taxonomy', async (c) => c.json({ data: await taxonomy.listAll() }));
  r.get('/taxonomy/:kind', async (c) => c.json({ data: await taxonomy.list(kindOf(c)) }));
  r.post('/taxonomy/:kind', async (c) => c.json({ data: await taxonomy.create(kindOf(c), parse(taxonomyCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.patch('/taxonomy/:kind/:id', async (c) => c.json({ data: await taxonomy.update(kindOf(c), uuidParam(c), parse(taxonomyUpdateSchema, await readJson(c)), actor(c)) }));
  r.post('/taxonomy/:kind/:id/merge', async (c) => c.json({ data: await taxonomy.merge(kindOf(c), uuidParam(c), parse(taxonomyMergeSchema, await readJson(c)).intoId, actor(c)) }));
  r.delete('/taxonomy/:kind/:id', async (c) => { await taxonomy.remove(kindOf(c), uuidParam(c), { force: c.req.query('force') === 'true' }, actor(c)); return c.body(null, 204); });
  return r;
}

export function publicTaxonomyRoutes({ taxonomy }) {
  const r = router();
  r.get('/taxonomy', async (c) => { c.header('Cache-Control', 'public, max-age=60'); return c.json({ data: await taxonomy.publicList() }); });
  return r;
}
