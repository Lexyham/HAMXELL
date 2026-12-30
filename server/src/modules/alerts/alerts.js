const WATCHED = /^auth\.(password\.changed|password_reset\.(requested|completed|factor_failed)|totp\.|recovery\.)/;

/** Posts security events to a webhook, at most one per event every 5 minutes. No user data is sent. */
export function createAlerts({ url, fetchImpl = fetch, now = Date.now }) {
  const last = new Map();
  const send = (event) => {
    if (!url || now() - (last.get(event) ?? -Infinity) < 300_000) return false;
    last.set(event, now());
    Promise.resolve(fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `HAMXELL security event: ${event}` }), signal: AbortSignal.timeout(5000) }))
      .catch(() => console.error('security alert could not be delivered'));
    return true;
  };
  return { send, onAudit: (action) => (WATCHED.test(action) ? send(action) : false) };
}
