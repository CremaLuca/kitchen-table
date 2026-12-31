import { isValidTimeZone } from '@kitchen-table/domain';
import { z } from 'zod';

export const LANGUAGES = ['en', 'it'] as const;
export type Language = (typeof LANGUAGES)[number];

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(emptyToUndefined, schema.optional());

const currencyList = z
  .string()
  .transform((v) => [
    ...new Set(
      v
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean),
    ),
  ])
  .pipe(
    z.array(
      z.string().refine((c) => Intl.supportedValuesOf('currency').includes(c), {
        message: 'not an ISO 4217 currency code',
      }),
    ),
  );

const oidcId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,49}$/)
  .refine((id) => id !== 'credential');
const oidcIssuer = z.url().refine((value) => {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}, 'must be an HTTP(S) issuer URL without credentials, query, or fragment');

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  ADMIN_USERNAME: z.string().min(3).max(30),
  ADMIN_PASSWORD: z.string().min(8),
  ADMIN_NAME: optional(z.string().min(1)),
  ADMIN_EMAIL: optional(z.email()),
  DEFAULT_LANGUAGE: z.enum(LANGUAGES).default('en'),
  DEFAULT_TIMEZONE: optional(z.string().refine(isValidTimeZone, 'unknown timezone')),
  DEFAULT_CURRENCIES: optional(currencyList),
  APP_NAME: optional(z.string()),
  PUBLIC_URL: z.url(),
  AUTH_BASE_URL: optional(z.url()),
  BETTER_AUTH_SECRET: z.string().min(32),
  OIDC_ID: optional(oidcId),
  OIDC_NAME: optional(z.string().trim().min(1).max(100)),
  OIDC_ISSUER: optional(oidcIssuer),
  OIDC_CLIENT_ID: optional(z.string().min(1)),
  OIDC_CLIENT_SECRET: optional(z.string().min(1)),
  SMTP_HOST: optional(z.string()),
  SMTP_PORT: optional(z.coerce.number().int().positive()),
  SMTP_USER: optional(z.string()),
  SMTP_PASSWORD: optional(z.string()),
  SMTP_FROM: optional(z.string()),
  VAPID_PUBLIC_KEY: optional(z.string()),
  VAPID_PRIVATE_KEY: optional(z.string()),
  VAPID_SUBJECT: optional(z.string()),
  GROUP_INVITE_SIGNUP: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export interface AppConfig {
  databaseUrl: string;
  admin: { username: string; password: string; name: string; email: string | undefined };
  defaultLanguage: Language;
  /** Seeds the instance defaults on first start only. */
  defaultTimezone: string | undefined;
  /** Seeded for every new user and group. */
  defaultCurrencies: readonly string[];
  appName: string;
  publicUrl: string;
  authBaseUrl: string;
  authSecret: string;
  oidcProvider: {
    id: string;
    name: string;
    issuer: string;
    clientId: string;
    clientSecret: string;
  } | null;
  smtp: { host: string; port: number; user?: string; password?: string; from: string } | null;
  /** Web push (VAPID) settings; null disables push, in-app notifications still work. */
  push: { publicKey: string; privateKey: string; subject: string } | null;
  /** Whether a group invite may create a new account (otherwise the invitee must already have one). */
  groupInviteSignup: boolean;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
}

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ConfigError(`Invalid environment: ${problems}`);
  }
  const e = parsed.data;
  const oidcValues = [
    e.OIDC_ID,
    e.OIDC_NAME,
    e.OIDC_ISSUER,
    e.OIDC_CLIENT_ID,
    e.OIDC_CLIENT_SECRET,
  ];
  if (oidcValues.some(Boolean) && oidcValues.some((value) => !value)) {
    throw new ConfigError(
      'Invalid environment: OIDC_ID, OIDC_NAME, OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET must all be set together',
    );
  }
  if (Boolean(e.VAPID_PUBLIC_KEY) !== Boolean(e.VAPID_PRIVATE_KEY)) {
    throw new ConfigError(
      'Invalid environment: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together',
    );
  }
  const publicUrl = e.PUBLIC_URL.replace(/\/+$/, '');
  return {
    databaseUrl: e.DATABASE_URL,
    admin: {
      username: e.ADMIN_USERNAME,
      password: e.ADMIN_PASSWORD,
      name: e.ADMIN_NAME ?? e.ADMIN_USERNAME,
      email: e.ADMIN_EMAIL,
    },
    defaultLanguage: e.DEFAULT_LANGUAGE,
    defaultTimezone: e.DEFAULT_TIMEZONE,
    defaultCurrencies: e.DEFAULT_CURRENCIES?.length ? e.DEFAULT_CURRENCIES : ['EUR', 'USD'],
    appName: e.APP_NAME?.trim() || 'Kitchen table',
    publicUrl,
    authBaseUrl: (e.AUTH_BASE_URL ?? publicUrl).replace(/\/+$/, ''),
    authSecret: e.BETTER_AUTH_SECRET,
    oidcProvider:
      e.OIDC_ID && e.OIDC_NAME && e.OIDC_ISSUER && e.OIDC_CLIENT_ID && e.OIDC_CLIENT_SECRET
        ? {
            id: e.OIDC_ID,
            name: e.OIDC_NAME,
            issuer: e.OIDC_ISSUER,
            clientId: e.OIDC_CLIENT_ID,
            clientSecret: e.OIDC_CLIENT_SECRET,
          }
        : null,
    smtp: e.SMTP_HOST
      ? {
          host: e.SMTP_HOST,
          port: e.SMTP_PORT ?? 587,
          ...(e.SMTP_USER ? { user: e.SMTP_USER } : {}),
          ...(e.SMTP_PASSWORD ? { password: e.SMTP_PASSWORD } : {}),
          from: e.SMTP_FROM ?? `no-reply@${new URL(publicUrl).hostname}`,
        }
      : null,
    push:
      e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY
        ? {
            publicKey: e.VAPID_PUBLIC_KEY,
            privateKey: e.VAPID_PRIVATE_KEY,
            subject: e.VAPID_SUBJECT ?? publicUrl,
          }
        : null,
    groupInviteSignup: e.GROUP_INVITE_SIGNUP,
    logLevel: e.LOG_LEVEL,
  };
}
