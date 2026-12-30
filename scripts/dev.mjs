// `npm run dev`: in-memory PostgreSQL by default; outbound integrations are opt-in.
import { spawn } from 'node:child_process';

if (process.env.NODE_ENV === 'production') {
  console.error('npm run dev will not run with NODE_ENV=production. Use npm start.');
  process.exit(1);
}
process.env.NODE_ENV = 'development';

const hasLocalDatabaseOverride = Boolean(process.env.DEV_DATABASE_URL);
let embeddedDb;
let dbServer;
try {
  if (hasLocalDatabaseOverride) {
    process.env.DATABASE_URL = process.env.DEV_DATABASE_URL;
  } else {
    const [{ PGlite }, { PGLiteSocketServer }] = await Promise.all([
      import('@electric-sql/pglite'),
      import('@electric-sql/pglite-socket'),
    ]);
    embeddedDb = new PGlite();
    await embeddedDb.waitReady;
    dbServer = new PGLiteSocketServer({ db: embeddedDb, host: '127.0.0.1', port: 5433 });
    await dbServer.start();
    process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5433/postgres';
    console.log('Development database: in-memory PostgreSQL (data is discarded on exit)');
  }
} catch (error) {
  console.error(`Could not start the development database: ${error.message}`);
  await dbServer?.stop();
  await embeddedDb?.close();
  process.exit(1);
}

const appServer = spawn(process.execPath, ['server/src/main.js'], { stdio: 'inherit', env: process.env });
let cleaned = false;
const cleanup = async () => {
  if (cleaned) return;
  cleaned = true;
  await dbServer?.stop();
  await embeddedDb?.close();
};

process.on('SIGINT', () => appServer.kill());
process.on('SIGTERM', () => appServer.kill());
appServer.once('error', async (error) => {
  console.error(`Could not start the development server: ${error.message}`);
  await cleanup();
  process.exitCode = 1;
});
appServer.once('exit', async (code, signal) => {
  await cleanup();
  process.exitCode = signal ? 1 : (code ?? 1);
});
