// Development isolation. No dependencies, so it can be tested on its own.
import net from 'node:net';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const isLoopback = (host) => LOOPBACK.has(String(host).toLowerCase());

export function originMatches(origin, expected, allowLoopbackAliases = false) {
  if (origin === expected) return true;
  if (!allowLoopbackAliases || typeof origin !== 'string' || typeof expected !== 'string') return false;
  try {
    const actual = new URL(origin); const configured = new URL(expected);
    return actual.origin === origin && configured.origin === expected && actual.protocol === configured.protocol && actual.port === configured.port && isLoopback(actual.hostname) && isLoopback(configured.hostname);
  } catch { return false; }
}

/** Returns the reasons a development environment would reach real services. */
export function devViolations(env) {
  const bad = [];
  if (env.DATABASE_URL) {
    let url = null;
    try { url = new URL(env.DATABASE_URL); } catch { /* reported below; never echo the value */ }
    if (!url || !isLoopback(url.hostname) || url.searchParams.has('host')) bad.push('DATABASE_URL must point to PostgreSQL on this machine');
  }
  if (env.STORAGE_DRIVER === 's3') bad.push('STORAGE_DRIVER must be local');
  return bad;
}

/** Makes every non-loopback TCP/TLS connection from this process fail. */
export function blockExternalNetwork() {
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function connect(...args) {
    // net.connect() passes a pre-normalised array; direct calls pass (options) or (port, host).
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const isOptions = typeof first === 'object' && first !== null;
    const isPipe = isOptions ? Boolean(first.path) : typeof first === 'string' && Number.isNaN(Number(first));
    const host = isOptions ? first.host : (typeof args[1] === 'string' ? args[1] : undefined);
    if (!isPipe && !isLoopback(host || 'localhost')) {
      const error = Object.assign(new Error(`development mode blocked a connection to ${host}`), { code: 'DEV_NETWORK_BLOCKED' });
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return original.apply(this, args);
  };
  return () => { net.Socket.prototype.connect = original; };
}

/** A server outside production may only be reachable from this machine. */
export function localServerViolations({ HOST, PUBLIC_ORIGIN }) {
  const bad = [];
  if (!isLoopback(HOST)) bad.push('HOST must be a loopback address unless NODE_ENV=production');
  let name = '';
  try { name = new URL(PUBLIC_ORIGIN).hostname; } catch { /* reported below */ }
  if (!isLoopback(name)) bad.push('PUBLIC_ORIGIN must be localhost unless NODE_ENV=production');
  return bad;
}

/** host:port/database for operator messages; never includes credentials. */
export function describeDb(value) {
  try { const u = new URL(value); return `${u.host}${u.pathname}`; } catch { return 'unreadable database URL'; }
}
