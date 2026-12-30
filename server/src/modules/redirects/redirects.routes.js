import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { redirectCreateSchema, redirectUpdateSchema } from '../../../../shared/validation/redirects.js';

export function redirectRoutes({ redirects }) {
  const r = router();
  const actor = (c) => c.get('auth').user.id;
  r.get('/redirects', async (c) => c.json({ data: await redirects.list() }));
  r.post('/redirects', async (c) => c.json({ data: await redirects.create(parse(redirectCreateSchema, await readJson(c)), actor(c)) }, 201));
  r.get('/redirects/:id', async (c) => c.json({ data: await redirects.get(uuidParam(c)) }));
  r.patch('/redirects/:id', async (c) => c.json({ data: await redirects.update(uuidParam(c), parse(redirectUpdateSchema, await readJson(c)), actor(c)) }));
  r.delete('/redirects/:id', async (c) => { await redirects.remove(uuidParam(c), actor(c)); return c.body(null, 204); });
  return r;
}

export function redirectHandler({ redirects }) {
  return async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
    const hit = await redirects.resolve(c.req.path);
    if (!hit) return next();
    redirects.recordHit(hit.id);
    let to = hit.to;
    if (to.startsWith('/') && !to.includes('?')) { const q = new URL(c.req.url).search; if (q) to += q; }
    const permanent = hit.status === 301 || hit.status === 308;
    c.header('Cache-Control', permanent ? 'public, max-age=300' : 'no-store');
    return c.redirect(to, hit.status);
  };
}
