const PUBLIC_PAGE = /^\/(?:|about|capabilities|changelog|privacy|terms|lab|projects(?:\/[a-z0-9-]+)?|journal(?:\/[a-z0-9-]+)?)$/;
const MAX_BYTES = 512 * 1024;

export const isPublicPage = (path) => PUBLIC_PAGE.test(path);

// Null means "do not share this response": any credential at all bypasses the cache.
export function pageKey(req) {
  const h = req.headers;
  if (req.method !== 'GET' || h.cookie || h.authorization || (req.url?.length ?? 0) > 512) return null;
  const url = new URL(`http://x${req.url}`);
  if (!isPublicPage(url.pathname)) return null;
  url.searchParams.sort();
  return JSON.stringify([h.host, h['x-forwarded-host'], h['x-forwarded-proto'], url.pathname, url.searchParams.toString()]);
}

// Renders into a buffer so the status and headers can be checked before anything is stored.
export async function renderCached({ cache, key, web, incoming, outgoing }) {
  const hit = cache.getPage(key);
  outgoing.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  outgoing.setHeader('Vary', 'Cookie, Authorization');
  if (hit) {
    outgoing.setHeader('X-Cache', 'HIT');
    outgoing.setHeader('Content-Type', 'text/html; charset=utf-8');
    outgoing.end(hit);
    return;
  }
  const startedAt = cache.generation;
  const { writeHead, write, end } = outgoing;
  const chunks = [];
  const keep = (chunk, enc) => { if (chunk && typeof chunk !== 'function') chunks.push(Buffer.from(chunk, typeof enc === 'string' ? /** @type {BufferEncoding} */ (enc) : undefined)); };
  const done = await new Promise((resolve, reject) => {
    outgoing.writeHead = (status, a, b) => {
      outgoing.statusCode = status;
      for (const [k, v] of Object.entries((typeof a === 'object' ? a : b) ?? {})) outgoing.setHeader(k, v);
      return outgoing;
    };
    outgoing.write = (chunk, enc, cb) => { keep(chunk, enc); (typeof enc === 'function' ? enc : cb)?.(); return true; };
    outgoing.end = (chunk, enc) => { keep(chunk, enc); resolve(true); return outgoing; };
    outgoing.once('close', () => resolve(false));
    Promise.resolve(web(incoming, outgoing, (err) => {
      outgoing.statusCode = err ? 500 : 404;
      outgoing.end(err ? 'Internal error' : 'Not found');
    })).catch(reject);
  }).finally(() => Object.assign(outgoing, { writeHead, write, end }));
  if (!done) return;
  const body = Buffer.concat(chunks);
  const shareable = outgoing.statusCode === 200 && !outgoing.getHeader('set-cookie') && body.length <= MAX_BYTES
    && String(outgoing.getHeader('content-type')).startsWith('text/html')
    && !/private|no-store/.test(String(outgoing.getHeader('cache-control')));
  if (shareable) cache.setPage(key, body, startedAt);
  else if (outgoing.statusCode !== 200) outgoing.setHeader('Cache-Control', 'no-store');
  outgoing.setHeader('X-Cache', shareable ? 'MISS' : 'BYPASS');
  outgoing.end(body);
}
