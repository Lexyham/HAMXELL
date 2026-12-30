import { describeDb } from '../server/src/config/devGuard.js';
import { loadConfig } from '../server/src/config/index.js';
import { createDb } from '../server/src/database/client.js';
import { createAuthService } from '../server/src/modules/auth/auth.service.js';
const cfg = loadConfig(); console.log(`target database: ${describeDb(cfg.DATABASE_URL)}`); const { db, close } = createDb(cfg.DATABASE_URL);
const u = await createAuthService({ db, config: cfg }).createOwner(process.env.OWNER_EMAIL, process.env.OWNER_PASSWORD);
console.log('owner created:', u.email); await close();
