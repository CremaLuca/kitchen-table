import { eq } from 'drizzle-orm';
import { createAuth, type Auth } from './auth';
import type { AppConfig } from '../config';
import type { AppDeps } from '../context';
import type { Db } from '../db';
import { user } from '../db/auth-schema';
import { seedOwner } from '../services/seed';
import {
  createUserSettings,
  ensureDefaultSettings,
  getDefaultSettings,
} from '../services/settings';
import { createUser } from '../services/users';

/** Wires Better Auth so every new user gets settings, currencies and categories. */
export function buildAuth(db: Db, config: AppConfig): Auth {
  return createAuth({
    db,
    config,
    onUserCreated: async (u) => {
      await createUserSettings(db, u.id);
      const { language } = await getDefaultSettings(db);
      await seedOwner(db, { ownerType: 'user', ownerId: u.id }, language, config.defaultCurrencies);
    },
  });
}

/** Idempotent: creates the default-settings row and the administrator from env vars. */
export async function bootstrap(
  deps: Pick<AppDeps, 'db' | 'auth' | 'config' | 'logger'>,
): Promise<void> {
  const { db, auth, config, logger } = deps;
  await ensureDefaultSettings(db, config);
  const username = config.admin.username.toLowerCase();
  const [existing] = await db
    .select({ id: user.id, isAdmin: user.isAdmin })
    .from(user)
    .where(eq(user.username, username));
  if (existing) {
    if (!existing.isAdmin)
      await db.update(user).set({ isAdmin: true }).where(eq(user.id, existing.id));
    return;
  }
  const created = await createUser(
    { db, auth },
    {
      username,
      password: config.admin.password,
      name: config.admin.name,
      ...(config.admin.email ? { email: config.admin.email } : {}),
    },
  );
  await db.update(user).set({ isAdmin: true }).where(eq(user.id, created.id));
  logger.info({ username }, 'administrator created');
}
