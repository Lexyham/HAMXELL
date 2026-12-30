import { scheduleRollup } from './modules/analytics/rollup.js';
import { scheduleReactionReconciliation } from './modules/analytics/reactions.js';
import http from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { loadConfig } from './config/index.js';
import { blockExternalNetwork, localServerViolations } from './config/devGuard.js';
import { createDb } from './database/client.js';
import { runMigrations } from './database/migrate.js';
import { createCache } from './modules/cache/cache.js';
import { createLocalStorage } from './modules/media/media.service.js';
import { createS3Storage } from './modules/media/s3-storage.js';
import { createApp } from './app/createApp.js';
import { bootstrapDevelopmentOwner } from './modules/auth/dev-owner.js';
import { safeErrorMessage } from './core/errors.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Only messages are printed: error objects can carry connection strings or query parameters.
const fail = (stage, error) => {
  console.error(`HAMXELL failed to start (${stage}): ${safeErrorMessage(error)}`);
  process.exit(1);
};
const step = async (stage, fn) => { try { return await fn(); } catch (e) { return fail(stage, e); } };

// A server started without NODE_ENV is production, however it was launched.
process.env.NODE_ENV ||= 'production';
const config = await step('configuration', () => loadConfig());
if (!config.isProd) {
  const bad = localServerViolations(config);
  if (bad.length) fail('configuration', new Error(bad.join('; ')));
  if (config.DEV_ALLOW_EXTERNAL_SERVICES !== 'true') {
    blockExternalNetwork();
    console.warn(`${config.NODE_ENV} mode: connections outside this machine are blocked`);
  } else {
    console.warn(`${config.NODE_ENV} mode: outbound integrations are enabled`);
  }
}

const ASTRO_ENTRY = '../../apps/web/dist/server/entry.mjs';
let web = null;
try { web = (await import(ASTRO_ENTRY)).handler; } catch (e) {
  if (config.isProd) fail('storefront build; run npm run build:web', e);
  console.warn('apps/web not built; storefront pages unavailable (run npm run build:web)');
}

const { db, pool } = await step('database configuration', () => createDb(config.DATABASE_URL));
// An idle client losing its connection must not crash the process; the pool replaces it.
pool.on('error', (e) => console.warn(`database connection lost: ${safeErrorMessage(e)}`));
await step('database connection', () => pool.query('select 1'));
if (config.AUTO_MIGRATE === 'true') await step('database migration', () => runMigrations(db));
const cache = createCache({ pool, connectionString: config.DATABASE_URL });
await cache.start();

const storage = await step('media storage', () => (config.STORAGE_DRIVER === 's3'
  ? createS3Storage({ endpoint: config.S3_ENDPOINT, region: config.S3_REGION, bucket: config.S3_BUCKET, accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY, pathStyle: config.S3_PATH_STYLE === 'true', prefix: config.S3_KEY_PREFIX, multipartThreshold: config.S3_MULTIPART_THRESHOLD_MB * 1024 * 1024, partSize: config.S3_MULTIPART_PART_MB * 1024 * 1024 })
  : createLocalStorage(config.MEDIA_DIR)));
const { app, services } = await step('application setup', () => createApp({ config, db, pool, cache, storage, web }));
await step('development owner bootstrap', () => bootstrapDevelopmentOwner({
  nodeEnv: config.NODE_ENV, db, auth: services.auth,
  email: config.DEV_OWNER_EMAIL, password: config.DEV_OWNER_PASSWORD,
}));

const enqueueDaily = () => {
  scheduleRollup(services.jobs).catch((e) => console.warn(`could not queue analytics.rollup: ${safeErrorMessage(e)}`));
  const day = new Date().toISOString().slice(0, 10);
  const week = `${new Date().getUTCFullYear()}-w${Math.floor((Date.now() / 86400_000 + 3) / 7)}`;
  services.jobs.enqueue('imports.resync', {}, { idempotencyKey: `imports.resync:${week}` }).catch((e) => console.warn(`could not queue imports.resync: ${safeErrorMessage(e)}`));
  for (const name of ['retention.purge', 'media.sweep', 'vault.reminders', 'vault.attachments.migrate']) services.jobs.enqueue(name, {}, { idempotencyKey: `${name}:${day}` }).catch((e) => console.warn(`could not queue ${name}: ${safeErrorMessage(e)}`));
  scheduleReactionReconciliation(services.jobs).catch((e) => console.warn(`could not schedule reaction reconciliation: ${safeErrorMessage(e)}`));
};

const server = http.createServer(getRequestListener(app.fetch));
let daily = null;
server.on('error', (e) => fail(`listening on ${config.HOST}:${config.PORT}`, e));
// Background work starts only once the server owns its port.
server.listen(config.PORT, config.HOST, () => {
  // A follow-up job is safe to requeue: delivery claims the row once and never resends one already handed off.
services.jobs.start({ recoverKinds: ['followups.send'] });
  enqueueDaily();
  daily = setInterval(enqueueDaily, 6 * 3_600_000);
  daily.unref();
  console.log(`HAMXELL listening on ${config.HOST}:${config.PORT} (${config.NODE_ENV})`);
});

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  // A stuck job or connection must not block the exit; an interrupted job is recovered on the next start.
  setTimeout(() => { console.error('shutdown timed out'); process.exit(1); }, SHUTDOWN_TIMEOUT_MS).unref();
  if (daily) clearInterval(daily);
  const closed = new Promise((resolve) => server.close(resolve));
  server.closeIdleConnections();
  try {
    await Promise.all([closed, services.jobs.stop()]);
    await cache.stop();
    await pool.end();
  } catch (e) {
    console.error(`shutdown error: ${safeErrorMessage(e)}`);
    process.exit(1);
  }
  process.exit(0);
};
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
