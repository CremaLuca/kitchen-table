import { apiKey } from '@better-auth/api-key';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { genericOAuth, username } from 'better-auth/plugins';
import { z } from 'zod';
import type { AppConfig } from '../config';
import { schema, type Db } from '../db';

export const API_KEY_PREFIX = 'mm_';

export function oidcAccountBelongsToIssuer(accountId: string, issuer: string): boolean {
  try {
    const parsed: unknown = JSON.parse(accountId);
    return (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed[0] === issuer &&
      typeof parsed[1] === 'string' &&
      parsed[1].length > 0
    );
  } catch {
    return false;
  }
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  username?: string | null;
}

export interface CreateAuthOptions {
  db: Db;
  config: Pick<AppConfig, 'authSecret' | 'authBaseUrl' | 'publicUrl' | 'oidcProvider'>;
  /** Runs after any user row is created (seeds settings, categories, currencies). */
  onUserCreated?: (user: AuthUser) => Promise<void>;
}

export function createAuth({ db, config, onUserCreated }: CreateAuthOptions) {
  const claims = z.object({
    iss: z.string(),
    sub: z.string().min(1),
    email: z.email(),
    email_verified: z.boolean().optional(),
    name: z.string().optional(),
    picture: z.string().optional(),
  });
  return betterAuth({
    secret: config.authSecret,
    baseURL: config.authBaseUrl,
    basePath: '/api/auth',
    trustedOrigins: [config.publicUrl, config.authBaseUrl],
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, autoSignIn: false },
    account: { accountLinking: { requireLocalEmailVerified: false } },
    session: {
      additionalFields: {
        loginProvider: { type: 'string', required: false, input: false },
      },
    },
    user: {
      additionalFields: {
        isAdmin: { type: 'boolean', defaultValue: false, input: false },
      },
    },
    plugins: [
      username(),
      genericOAuth({
        config: (config.oidcProvider ? [config.oidcProvider] : []).map((provider) => ({
          providerId: provider.id,
          name: provider.name,
          discoveryUrl: `${provider.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
          clientId: provider.clientId,
          clientSecret: provider.clientSecret,
          scopes: ['openid', 'email', 'profile'],
          pkce: true,
          requireIdTokenVerification: true,
          accountSubject: ({ profile }) => {
            if (typeof profile.sub !== 'string' || !profile.sub) {
              throw new Error('OIDC subject is missing');
            }
            // OIDC subjects are unique only within an issuer.
            return JSON.stringify([provider.issuer, profile.sub]);
          },
          getUserInfo: async (tokens) => {
            if (!tokens.idToken) return null;
            const payload = tokens.idToken.split('.')[1];
            if (!payload) return null;
            let decoded: unknown;
            try {
              decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
            } catch {
              return null;
            }
            const parsed = claims.safeParse(decoded);
            if (!parsed.success || parsed.data.iss !== provider.issuer) return null;
            return {
              sub: parsed.data.sub,
              email: parsed.data.email,
              emailVerified: parsed.data.email_verified === true,
              name: parsed.data.name || parsed.data.email,
              image: parsed.data.picture,
            };
          },
        })),
      }),
      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        rateLimit: { enabled: false },
        enableMetadata: false,
      }),
    ],
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            const path = context?.path;
            const provider = path?.startsWith('/callback/')
              ? (context?.params?.id ?? path.slice('/callback/'.length))
              : '';
            if (config.oidcProvider?.id === provider) {
              // Preserve the issuer so old sessions do not log out a replacement provider.
              return {
                data: {
                  ...session,
                  loginProvider: JSON.stringify([provider, config.oidcProvider.issuer]),
                },
              };
            }
          },
        },
      },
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
