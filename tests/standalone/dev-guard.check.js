// Run: node --test tests/standalone/dev-guard.check.js
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import tls from 'node:tls';
import { blockExternalNetwork, devViolations, originMatches } from '../../server/src/config/devGuard.js';

const failure = (socket) => new Promise((resolve) => socket.once('error', (e) => resolve(e.code)));

test('blocks external fetch, TLS and HTTP but allows loopback', async (t) => {
  t.after(blockExternalNetwork());
  await assert.rejects(fetch('https://api.brevo.com/'), (e) => e.cause?.code === 'DEV_NETWORK_BLOCKED');
  assert.equal(await failure(tls.connect(465, 'smtp.example.com')), 'DEV_NETWORK_BLOCKED');
  assert.equal(await failure(http.get('http://93.184.216.34/')), 'DEV_NETWORK_BLOCKED');
  const server = http.createServer((q, s) => s.end('ok')).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { connection: 'close' } });
  assert.equal(await res.text(), 'ok');
});

test('rejects production resources in development', () => {
  assert.deepEqual(devViolations({ DATABASE_URL: 'postgres://u:p@localhost/x' }), []);
  assert.equal(devViolations({ DATABASE_URL: 'postgres://u:p@db.example.com/x' }).length, 1);
  assert.equal(devViolations({ DATABASE_URL: 'postgres://u:p@localhost/x?host=db.example.com' }).length, 1);
  assert.equal(devViolations({ STORAGE_DRIVER: 's3', SECURITY_ALERT_WEBHOOK: 'https://x' }).length, 1);
  assert.deepEqual(devViolations({ DATABASE_URL: 'postgres://u:p@localhost/x', TURNSTILE_SECRET_KEY: 'configured' }), []);
});

test('allows only equivalent loopback aliases for development origins', () => {
  assert.equal(originMatches('http://localhost:4321', 'http://127.0.0.1:4321', true), true);
  assert.equal(originMatches('http://127.0.0.1:4321', 'http://localhost:4321', true), true);
  assert.equal(originMatches('http://localhost:4322', 'http://127.0.0.1:4321', true), false);
  assert.equal(originMatches('https://attacker.example', 'http://127.0.0.1:4321', true), false);
  assert.equal(originMatches('http://localhost:4321', 'http://127.0.0.1:4321', false), false);
});

test('server entry point refuses non-production; npm run dev refuses production', async () => {
  const { spawnSync } = await import('node:child_process');
  const run = (file, mode) => spawnSync(process.execPath, [file], { env: { ...process.env, NODE_ENV: mode }, encoding: 'utf8', timeout: 10_000 });
  for (const mode of ['development', 'test']) assert.match(run('server/src/start.js', mode).stderr, /only runs with NODE_ENV=production/);
  assert.match(run('scripts/dev.mjs', 'production').stderr, /will not run/);
});
