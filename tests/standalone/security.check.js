// Run: node --test tests/standalone/security.check.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { secretProblems, DEV_MASTER_KEY, DEV_SERVER_SECRET } from '../../server/src/config/secrets.js';
import { localServerViolations, describeDb } from '../../server/src/config/devGuard.js';

const good = { MASTER_ENCRYPTION_KEY: randomBytes(32).toString('base64'), SERVER_SECRET: randomBytes(48).toString('base64url') };
const fails = (patch) => secretProblems({ ...good, ...patch }).length > 0;

test('production secrets', () => {
  assert.deepEqual(secretProblems(good), []);
  assert.deepEqual(secretProblems({ ...good, MASTER_ENCRYPTION_KEY: good.MASTER_ENCRYPTION_KEY.replace('=', '') }), []);
  for (const SERVER_SECRET of ['', '   ', 'short', 's'.repeat(48), DEV_SERVER_SECRET]) assert.ok(fails({ SERVER_SECRET }));
  for (const MASTER_ENCRYPTION_KEY of ['', 'c2hvcnQ=', DEV_MASTER_KEY, Buffer.alloc(32, 1).toString('base64'), `!!${good.MASTER_ENCRYPTION_KEY}`]) assert.ok(fails({ MASTER_ENCRYPTION_KEY }));
});

test('non-production servers stay local, and descriptions hide credentials', () => {
  assert.deepEqual(localServerViolations({ HOST: '127.0.0.1', PUBLIC_ORIGIN: 'http://localhost:4321' }), []);
  assert.equal(localServerViolations({ HOST: '0.0.0.0', PUBLIC_ORIGIN: 'https://example.com' }).length, 2);
  assert.equal(describeDb('postgres://user:hunter2@db.example.com:5432/x'), 'db.example.com:5432/x');
});

test('shell database guard', () => {
  const local = (url) => spawnSync('bash', ['-c', '. scripts/db-guard.sh; db_is_local "$1"', 'x', url], { env: { PATH: process.env.PATH } }).status === 0;
  for (const url of ['postgres://u:p@localhost/x', 'postgresql://127.0.0.1:5432/x', 'postgres://[::1]/x']) assert.ok(local(url), url);
  for (const url of ['postgres://u:p@db.example.com/x', 'postgres://localhost.evil.com/x', 'postgres://localhost/x?host=db', 'postgres://localhost,db/x', 'postgres:///x', 'dbname=x', 'x']) assert.ok(!local(url), url);
});
