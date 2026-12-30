export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function turnstileEnabled(config) {
  return Boolean(config.TURNSTILE_SITE_KEY && config.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstile({ secret, token, ip, fetchImpl = fetch, timeoutMs = 5000 }) {
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) return { ok: false, reason: 'missing' };
  const body = new URLSearchParams({ secret, response: token });
  if (ip && ip !== 'local') body.set('remoteip', ip);
  let res;
  try {
    res = await fetchImpl(SITEVERIFY_URL, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (!res.ok) return { ok: false, reason: 'unavailable' };
  let json;
  try { json = await res.json(); } catch { return { ok: false, reason: 'unavailable' }; }
  if (json?.success === true) return { ok: true };
  const codes = Array.isArray(json?.['error-codes']) ? json['error-codes'] : [];
  if (codes.includes('internal-error')) return { ok: false, reason: 'unavailable' };
  return { ok: false, reason: 'rejected' };
}
