import { describeDb } from '../server/src/config/devGuard.js';
import { loadConfig } from '../server/src/config/index.js';
import { createDb } from '../server/src/database/client.js';
import { createAuthService } from '../server/src/modules/auth/auth.service.js';
import { auditLogs } from '../server/src/database/schema.js';
const cfg = loadConfig(); console.log(`target database: ${describeDb(cfg.DATABASE_URL)}`); const { db, close } = createDb(cfg.DATABASE_URL);
const u = await createAuthService({ db, config: cfg }).resetOwnerAccess(process.env.OWNER_EMAIL, process.env.NEW_PASSWORD, { disableTotp: process.env.DISABLE_TOTP === '1' });
await db.insert(auditLogs).values({ actorUserId: u.id, action: 'auth.owner.reset_cli', metadata: { disableTotp: process.env.DISABLE_TOTP === '1' } });
console.log('access reset for', u.email, '- all sessions revoked'); await close();
