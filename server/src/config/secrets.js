// Production secret strength rules. No dependencies, so they can be tested on their own.
export const DEV_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
export const DEV_SERVER_SECRET = 'dev-only-server-secret-change-me-0123456789';

/** Returns why production secrets are unacceptable. Never includes a secret value. */
export function secretProblems({ SERVER_SECRET: secret = '', MASTER_ENCRYPTION_KEY: key = '' }) {
  if (!secret.trim() || !key.trim()) return ['MASTER_ENCRYPTION_KEY and SERVER_SECRET are required in production'];
  const bytes = Buffer.from(key.trim(), 'base64');
  if (secret === DEV_SERVER_SECRET || bytes.equals(Buffer.from(DEV_MASTER_KEY, 'base64'))) return ['the built-in development secrets cannot be used in production'];
  const bad = [];
  // base64 or base64url, padding optional, so existing valid keys keep working.
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(key.trim()) || bytes.length !== 32) bad.push('MASTER_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  else if (new Set(bytes).size < 16) bad.push('MASTER_ENCRYPTION_KEY is too predictable; use 32 random bytes');
  if (secret.length < 32 || new Set(secret).size < 12 || /change[-_ ]?me|dev[-_]only|placeholder/i.test(secret)) {
    bad.push('SERVER_SECRET is too weak; use at least 32 random characters');
  }
  return bad;
}
