export class AppError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}
export const notFound = (what = 'resource') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (code, message, details) => new AppError(409, code, message, details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'Forbidden') => new AppError(403, 'FORBIDDEN', message);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidParam(c, name = 'id') {
  const v = c.req.param(name);
  if (!v || !UUID.test(v)) throw notFound();
  return v;
}

export async function readJson(c) {
  const body = await c.req.json();
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new AppError(422, 'VALIDATION_FAILED', 'Request body must be a JSON object', []);
  return body;
}

export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Request validation failed',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

/** A log-safe description. Drizzle's own message lists the query parameters, which may hold secrets or personal data. */
export function safeErrorMessage(err) {
  const message = String(err?.message ?? err);
  if (!message.startsWith('Failed query:')) return message;
  return `database query failed: ${[err?.cause?.code, err?.cause?.message].filter(Boolean).join(' ')}`;
}

export function errorHandler(logger = console) {
  return (err, c) => {
    if (err instanceof AppError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details ?? [] } }, err.status);
    }
    if (err?.name === 'HTTPException' && err.getResponse) return err.getResponse();
    const pg = err?.code ?? err?.cause?.code;
    if (pg === '23503') return c.json({ error: { code: 'REFERENCE_INVALID', message: 'A referenced record does not exist', details: [] } }, 422);
    if (pg === '23505') return c.json({ error: { code: 'CONFLICT', message: 'A record with these values already exists', details: [] } }, 409);
    if (err instanceof SyntaxError) return c.json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body', details: [] } }, 400);
    logger.error('unhandled', safeErrorMessage(err));
    return c.json({ error: { code: 'INTERNAL', message: 'Internal server error', details: [] } }, 500);
  };
}
