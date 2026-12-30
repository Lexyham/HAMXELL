import { describe, it, expect } from 'vitest';
import { loadConfig } from '../../server/src/config/index.js';

describe('Turnstile configuration', () => {
  it('refuses a half-configured pair', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', TURNSTILE_SITE_KEY: 'a' })).toThrow(/together/);
    expect(() => loadConfig({ NODE_ENV: 'test', TURNSTILE_SECRET_KEY: 'b' })).toThrow(/together/);
    expect(() => loadConfig({ NODE_ENV: 'test', TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: 'b' })).not.toThrow();
  });
});
