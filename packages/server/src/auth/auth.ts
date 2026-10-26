import { apiKey } from '@better-auth/api-key';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import type { AppConfig } from '../config';
import { schema, type Db } from '../db';

export const API_KEY_PREFIX = 'mm_';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  username?: string | null;
}

export interface CreateAuthOptions {
  db: Db;
  config: Pick<AppConfig, 'authSecret' | 'authBaseUrl' | 'publicUrl'>;
  /** Runs after any user row is created (seeds settings, categories, currencies). */
  onUserCreated?: (user: AuthUser) => Promise<void>;
}

export function createAuth({ db, config, onUserCreated }: CreateAuthOptions) {
  return betterAuth({
    secret: config.authSecret,
    baseURL: config.authBaseUrl,
    basePath: '/api/auth',
    trustedOrigins: [config.publicUrl, config.authBaseUrl],
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, autoSignIn: false },
    user: {
      additionalFields: {
        isAdmin: { type: 'boolean', defaultValue: false, input: false },
      },
    },
    plugins: [
      username(),
      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        rateLimit: { enabled: false },
        enableMetadata: false,
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await onUserCreated?.(user as AuthUser);
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
