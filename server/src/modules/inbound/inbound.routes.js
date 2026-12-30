import { bodyLimit } from 'hono/body-limit';
import { router } from '../../core/router.js';
import { parse, readJson, uuidParam } from '../../core/errors.js';
import { rateLimit } from '../../middleware/security.js';
import { MAX_JSON_BYTES } from './inbound.core.js';
import { followUpSchema, inboundConfigSchema, suppressionSchema } from '../../../../shared/validation/inbound.js';

const SECRET_KEY = 'integration.inbound_email';

export function inboundWebhookRoutes({ inbound }) {
  const r = router();
  // Mailgun posts attachments with the message; they are ignored, but the body must be readable to get the fields.
  const limit = bodyLimit({ maxSize: 10 * 1024 * 1024, onError: (c) => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Body too large', details: [] } }, 413) });
  const jsonLimit = bodyLimit({ maxSize: MAX_JSON_BYTES, onError: (c) => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Body too large', details: [] } }, 413) });
  const isForm = (c) => /^(multipart\/form-data|application\/x-www-form-urlencoded)/i.test(c.req.header('content-type') ?? '');
  // Refuse before buffering anything: not configured, or a JSON delivery with no signature headers.
  const gate = async (c, next) => {
    const provider = await inbound.provider();
    if (!provider) return c.json({ error: { code: 'NOT_FOUND', message: 'Not accepted', details: [] } }, 404);
    if (provider === 'MAILGUN' ? !isForm(c) : !c.req.header('x-hamxell-signature')) return c.json({ error: { code: 'BAD_SIGNATURE', message: 'Not accepted', details: [] } }, 401);
    return (provider === 'MAILGUN' ? limit : jsonLimit)(c, next);
  };
  r.post('/webhooks/inbound-email', rateLimit({ name: 'inbound-email', limit: 120, windowMs: 60_000 }), gate, async (c) => {
    let request;
    if (isForm(c)) {
      let form;
      try { form = await c.req.parseBody(); } catch { return c.json({ error: { code: 'INVALID_MESSAGE', message: 'Malformed form data', details: [] } }, 406); }
      request = { fields: Object.fromEntries(Object.entries(form).filter(([, v]) => typeof v === 'string')) };
    } else {
      request = { rawBody: await c.req.text(), timestamp: c.req.header('x-hamxell-timestamp'), signature: c.req.header('x-hamxell-signature') };
    }
    const out = await inbound.receive(request);
    if (out.status === 200) return c.json({ data: { result: out.code } });
    return c.json({ error: { code: out.code, message: 'Not accepted', details: [] } }, out.status);
  });
  return r;
}

export function adminInboundRoutes({ inbound, cms }) {
  const r = router();
  const actor = (c) => c.get('auth').user.id;
  r.get('/settings/integrations/inbound-email', async (c) => {
    const s = await cms.secretGet(SECRET_KEY);
    return c.json({ data: s ? { configured: true, provider: s.public.provider, address: s.public.address } : { configured: false } });
  });
  r.put('/settings/integrations/inbound-email', rateLimit({ name: 'secret-write-inbound', limit: 10, windowMs: 15 * 60_000 }), async (c) => {
    const { provider, address, signingKey } = parse(inboundConfigSchema, await readJson(c));
    await cms.secretSet(SECRET_KEY, { public: { provider, address }, secret: { signingKey } }, actor(c));
    return c.json({ data: { configured: true, provider, address } });
  });
  r.delete('/settings/integrations/inbound-email', async (c) => { await cms.secretClear(SECRET_KEY, actor(c)); return c.body(null, 204); });
  r.get('/inquiries/:id/thread', async (c) => c.json({ data: await inbound.thread(uuidParam(c)) }));
  r.post('/inquiries/:id/follow-ups', async (c) => c.json({ data: await inbound.schedule(uuidParam(c), parse(followUpSchema, await readJson(c)), actor(c)) }, 201));
  r.delete('/follow-ups/:id', async (c) => c.json({ data: await inbound.cancel(uuidParam(c), actor(c)) }));
  r.get('/inbound-email/unmatched', async (c) => c.json({ data: await inbound.unmatched() }));
  r.get('/suppressions', async (c) => c.json({ data: await inbound.suppressions() }));
  r.post('/suppressions', async (c) => { await inbound.suppress(parse(suppressionSchema, await readJson(c)).email, actor(c)); return c.body(null, 204); });
  r.delete('/suppressions/:email', async (c) => { await inbound.unsuppress(parse(suppressionSchema, { email: c.req.param('email') }).email, actor(c)); return c.body(null, 204); });
  return r;
}
