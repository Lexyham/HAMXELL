import { users } from '../../database/schema.js';

export async function bootstrapDevelopmentOwner({ nodeEnv, db, auth, email, password }) {
  const configured = Boolean(email || password);
  if (nodeEnv !== 'development') {
    if (configured) throw new Error('DEV_OWNER_EMAIL and DEV_OWNER_PASSWORD are development-only');
    return false;
  }
  if (!configured) return false;
  if (!email || !password) throw new Error('DEV_OWNER_EMAIL and DEV_OWNER_PASSWORD must both be set');
  if (password.length < 12) throw new Error('DEV_OWNER_PASSWORD must be at least 12 characters');

  const [existing] = await db.select({ id: users.id }).from(users).limit(1);
  if (existing) return false;

  await auth.createOwner(email, password);
  return true;
}