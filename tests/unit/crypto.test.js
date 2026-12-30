import { describe, it, expect } from 'vitest';
import { encrypt, decrypt, totpAt, verifyTotp, base32Encode } from '../../server/src/core/crypto.js';

const KEY = Buffer.alloc(32, 9).toString('base64');
describe('AES-256-GCM', () => {
  it('round-trips and uses a unique IV per call', () => {
    const a = encrypt('sk-secret', KEY); const b = encrypt('sk-secret', KEY);
    expect(a).not.toBe(b); expect(decrypt(a, KEY)).toBe('sk-secret');
    expect(a).not.toContain('sk-secret');
  });
  it('rejects tampered ciphertext and wrong keys', () => {
    const c = encrypt('value', KEY).split('.'); c[3] = Buffer.from('xx').toString('base64url');
    expect(() => decrypt(c.join('.'), KEY)).toThrow();
    expect(() => decrypt(encrypt('v', KEY), Buffer.alloc(32, 1).toString('base64'))).toThrow();
  });
  it('rejects bad key length', () => expect(() => encrypt('x', Buffer.alloc(16).toString('base64'))).toThrow());
});
describe('TOTP (RFC 6238 vectors)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('matches the RFC SHA-1 test vectors (last 6 digits)', () => {
    expect(totpAt(secret, 59_000)).toBe('287082');
    expect(totpAt(secret, 1111111109_000)).toBe('081804');
    expect(totpAt(secret, 2000000000_000)).toBe('279037');
  });
  it('accepts +-1 step drift only', () => {
    expect(verifyTotp(secret, '287082', 59_000 + 30_000)).toBe(true);
    expect(verifyTotp(secret, '287082', 59_000 + 120_000)).toBe(false);
  });
});
