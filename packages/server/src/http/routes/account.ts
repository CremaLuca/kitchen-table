import { sql } from 'drizzle-orm';
import type { AppDeps } from '../../context';
import { assertAdmin } from '../../authz';
import { TooManyRequestsError, UnauthorizedError, ValidationError } from '../../errors';
import { createApiKey, listApiKeys, revokeApiKey } from '../../services/apikeys';
import { sendInviteMail, sendResetMail } from '../../services/mail';
import {
  getDefaultSettings,
  getUserSettings,
  updateDefaultSettings,
  updateUserSettings,
} from '../../services/settings';
import {
  acceptInvite,
  assertUsername,
  completePasswordReset,
  createInvite,
  createPasswordReset,
  createUser,
  deleteUser,
  getUser,
  inspectInvite,
  inspectPasswordReset,
  listInvites,
  listUsers,
  revokeInvite,
} from '../../services/users';
import {
  assertSameOrigin,
  authErrors,
  json,
  lookupErrors,
  noContent,
  route,
  security,
  writeErrors,
  type App,
} from '../helpers';
import { serializeApiKey, serializeSettings, serializeUser } from '../serialize';
import {
  ApiKeySchema,
  ErrorSchema,
  Instant,
  Language,
  SettingsPatchSchema,
  SettingsSchema,
  UserSchema,
  z,
} from '../schemas';

const NewUserSchema = z.object({
  username: z.string().regex(/^[a-zA-Z0-9_.]{3,30}$/),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(100).optional(),
  language: Language.optional(),
});

const InviteSchema = z
  .object({
    id: z.string(),
    email: z.string().nullable(),
    expiresAt: Instant,
    usedAt: Instant.nullable(),
    createdAt: Instant,
  })
  .openapi('Invite');

const CreatedInviteSchema = InviteSchema.extend({
  token: z.string().openapi({ description: 'Shown once; share the url with the invitee' }),
  url: z.string(),
  emailed: z.boolean().openapi({ description: 'True when the link was sent to the invite email' }),
}).openapi('CreatedInvite');

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const CreatedPasswordResetSchema = z
  .object({
    username: z.string().nullable(),
    name: z.string(),
    expiresAt: Instant,
    token: z.string().openapi({ description: 'Shown once; share the url with the user' }),
    url: z.string(),
    emailed: z.boolean().openapi({ description: 'True when the link was sent to the user email' }),
  })
  .openapi('CreatedPasswordReset');

const LoginSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(128),
});
const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

export function registerAccountRoutes(app: App, deps: AppDeps): void {
  // Cookie-session auth for the web UI; API clients use bearer keys instead.
  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/auth/login',
      tags: ['Auth'],
      summary: 'Log in with username and password',
      description: 'Sets the session cookie. API clients should use API keys instead.',
      request: {
        body: { required: true, content: { 'application/json': { schema: LoginSchema } } },
      },
      responses: {
        200: json(UserSchema, 'The logged-in user'),
        400: json(ErrorSchema, 'Malformed request'),
        401: json(ErrorSchema, 'Wrong username or password'),
        403: json(ErrorSchema, 'Cross-origin request'),
        429: json(ErrorSchema, 'Too many attempts; details.retryAfterSeconds says when to retry'),
      },
    }),
    async (c) => {
      assertSameOrigin(c.req.header('origin'), deps.config.publicUrl);
      // Go through the Better Auth handler so its own rate limiting still applies.
      const headers = new Headers(c.req.raw.headers);
      headers.set('content-type', 'application/json');
      headers.delete('content-length');
      const res = await deps.auth.handler(
        new Request(new URL('/api/auth/sign-in/username', c.req.url), {
          method: 'POST',
          headers,
          body: JSON.stringify(c.req.valid('json')),
        }),
      );
      if (!res.ok) {
        if (res.status === 429) {
          const retry = Number(res.headers.get('x-retry-after'));
          throw new TooManyRequestsError(Number.isFinite(retry) && retry > 0 ? retry : undefined);
        }
        throw new UnauthorizedError('Invalid username or password');
      }
      const { user } = (await res.json()) as { user: { id: string } };
      for (const cookie of res.headers.getSetCookie())
        c.header('set-cookie', cookie, { append: true });
      return c.json(serializeUser(await getUser(deps, user.id)), 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/auth/logout',
      tags: ['Auth'],
      security,
      summary: 'End the cookie session',
      responses: { 204: { description: 'Logged out' }, ...authErrors },
    }),
    async (c) => {
      if (!(await deps.auth.api.getSession({ headers: c.req.raw.headers }))) {
        throw new UnauthorizedError('A cookie session is required');
      }
      const { headers } = await deps.auth.api.signOut({
        headers: c.req.raw.headers,
        returnHeaders: true,
      });
      for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true });
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/auth/password',
      tags: ['Auth'],
      security,
      summary: 'Change your password',
      description: 'Needs a cookie session and the current password. Other sessions are revoked.',
      request: {
        body: { required: true, content: { 'application/json': { schema: PasswordChangeSchema } } },
      },
      responses: { 204: { description: 'Password changed' }, ...writeErrors },
    }),
    async (c) => {
      const session = await deps.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) throw new UnauthorizedError('A cookie session is required');
      const { headers } = await deps.auth.api
        .changePassword({
          headers: c.req.raw.headers,
          body: { ...c.req.valid('json'), revokeOtherSessions: true },
          returnHeaders: true,
        })
        .catch(() => {
          throw new ValidationError('invalid_password', 'Current password is incorrect');
        });
      for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true });
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/health',
      tags: ['System'],
      summary: 'Liveness and database check',
      responses: {
        200: json(z.object({ status: z.literal('ok') }), 'Healthy'),
        503: json(ErrorSchema, 'Database unreachable'),
      },
    }),
    async (c) => {
      try {
        await deps.db.execute(sql`select 1`);
      } catch (e) {
        deps.logger.error({ err: e }, 'health check failed');
        return c.json({ code: 'unavailable', message: 'Database unreachable' }, 503);
      }
      return c.json({ status: 'ok' as const }, 200);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/me',
      tags: ['Me'],
      security,
      responses: { 200: json(UserSchema, 'The authenticated user'), ...authErrors },
    }),
    async (c) => c.json(serializeUser(await getUser(deps, c.get('actor').userId)), 200),
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/settings',
      tags: ['Me'],
      security,
      responses: { 200: json(SettingsSchema, 'Your settings'), ...authErrors },
    }),
    async (c) =>
      c.json(serializeSettings(await getUserSettings(deps.db, c.get('actor').userId)), 200),
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/settings',
      tags: ['Me'],
      security,
      summary: 'Update your settings (timezone, first weekday, colors, language, default view)',
      request: {
        body: { required: true, content: { 'application/json': { schema: SettingsPatchSchema } } },
      },
      responses: { 200: json(SettingsSchema, 'Your settings'), ...writeErrors },
    }),
    async (c) =>
      c.json(
        serializeSettings(
          await updateUserSettings(deps.db, c.get('actor').userId, c.req.valid('json'), deps.now()),
        ),
        200,
      ),
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/api-keys',
      tags: ['API keys'],
      security,
      responses: { 200: json(z.array(ApiKeySchema), 'Your API keys'), ...authErrors },
    }),
    async (c) => c.json((await listApiKeys(deps, c.get('actor').userId)).map(serializeApiKey), 200),
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/api-keys',
      tags: ['API keys'],
      security,
      summary: 'Create an API key',
      description: 'The plaintext key is returned once. Send it as `Authorization: Bearer <key>`.',
      request: {
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                name: z.string().min(1).max(100),
                expiresInDays: z.number().int().min(1).max(3650).optional(),
              }),
            },
          },
        },
      },
      responses: {
        201: json(ApiKeySchema.extend({ key: z.string() }).openapi('CreatedApiKey'), 'The new key'),
        ...writeErrors,
      },
    }),
    async (c) => {
      const k = await createApiKey(deps, c.get('actor').userId, c.req.valid('json'));
      return c.json({ ...serializeApiKey(k), key: k.key }, 201);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/api-keys/{id}',
      tags: ['API keys'],
      security,
      summary: 'Revoke an API key',
      request: { params: z.object({ id: z.string() }) },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      await revokeApiKey(deps, c.get('actor').userId, c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  // Public invite flow
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/invites/{token}',
      tags: ['Invites'],
      summary: 'Check that an invite link is still usable',
      request: { params: z.object({ token: z.string().min(10).max(200) }) },
      responses: {
        200: json(
          z.object({
            email: z.string().nullable(),
            expiresAt: Instant,
            group: z
              .object({ name: z.string(), role: z.enum(['editor', 'viewer']) })
              .nullable()
              .openapi({ description: 'Set for group invites' }),
            allowsSignup: z.boolean().openapi({
              description: 'false: the invitee must log in to an existing account and join',
            }),
          }),
          'Usable invite',
        ),
        404: json(ErrorSchema, 'Invalid, used or expired'),
      },
    }),
    async (c) => {
      const i = await inspectInvite(deps, c.req.valid('param').token);
      return c.json({ ...i, expiresAt: i.expiresAt.toISOString() }, 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/invites/{token}/accept',
      tags: ['Invites'],
      summary: 'Join with a one-time invite link',
      request: {
        params: z.object({ token: z.string().min(10).max(200) }),
        body: { required: true, content: { 'application/json': { schema: NewUserSchema } } },
      },
      responses: {
        201: json(UserSchema, 'The new user'),
        403: json(ErrorSchema, 'Group invite that cannot create accounts'),
        404: json(ErrorSchema, 'Invalid, used or expired'),
        409: json(ErrorSchema, 'Username taken'),
        422: json(ErrorSchema, 'Invalid input'),
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      assertUsername(body.username);
      const created = await acceptInvite(deps, c.req.valid('param').token, body);
      return c.json(serializeUser(created), 201);
    },
  );

  // Public password-reset flow (links created by the administrator)
  const resetToken = z.object({ token: z.string().min(10).max(200) });

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/password-resets/{token}',
      tags: ['Password reset'],
      summary: 'Check that a password-reset link is still usable',
      request: { params: resetToken },
      responses: {
        200: json(
          z.object({ username: z.string().nullable(), name: z.string(), expiresAt: Instant }),
          'Usable link',
        ),
        404: json(ErrorSchema, 'Invalid, used or expired'),
      },
    }),
    async (c) => {
      const i = await inspectPasswordReset(deps, c.req.valid('param').token);
      return c.json({ ...i, expiresAt: i.expiresAt.toISOString() }, 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/password-resets/{token}',
      tags: ['Password reset'],
      summary: 'Set a new password with a one-time reset link',
      description: 'All sessions of the user end. Log in again afterwards.',
      request: {
        params: resetToken,
        body: {
          required: true,
          content: {
            'application/json': { schema: z.object({ password: z.string().min(8).max(128) }) },
          },
        },
      },
      responses: {
        204: { description: 'Password changed' },
        404: json(ErrorSchema, 'Invalid, used or expired'),
      },
    }),
    async (c) => {
      await completePasswordReset(deps, c.req.valid('param').token, c.req.valid('json').password);
      return c.body(null, 204);
    },
  );

  // Administrator
  const adminTag = ['Admin'];
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/admin/users',
      tags: adminTag,
      security,
      responses: { 200: json(z.array(UserSchema), 'All users'), ...authErrors },
    }),
    async (c) => {
      assertAdmin(c.get('actor'));
      return c.json((await listUsers(deps)).map(serializeUser), 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/admin/users',
      tags: adminTag,
      security,
      summary: 'Create a user directly',
      request: {
        body: {
          required: true,
          content: {
            'application/json': { schema: NewUserSchema.extend({ email: z.email().optional() }) },
          },
        },
      },
      responses: { 201: json(UserSchema, 'The new user'), ...writeErrors },
    }),
    async (c) => {
      assertAdmin(c.get('actor'));
      return c.json(serializeUser(await createUser(deps, c.req.valid('json'))), 201);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/admin/invites',
      tags: adminTag,
      security,
      responses: { 200: json(z.array(InviteSchema), 'Invites'), ...authErrors },
    }),
    async (c) => {
      assertAdmin(c.get('actor'));
      const rows = await listInvites(deps);
      return c.json(
        rows.map((i) => ({
          id: i.id,
          email: i.email,
          expiresAt: i.expiresAt.toISOString(),
          usedAt: iso(i.usedAt),
          createdAt: i.createdAt.toISOString(),
        })),
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/admin/invites',
      tags: adminTag,
      security,
      summary: 'Create a one-time invite link',
      description:
        'Without an email the link is not bound to anyone: the first person to use it wins.',
      request: {
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                email: z.email().optional(),
                expiresInHours: z
                  .number()
                  .int()
                  .min(1)
                  .max(24 * 30)
                  .optional(),
              }),
            },
          },
        },
      },
      responses: {
        201: json(CreatedInviteSchema, 'The invite, with its one-time link'),
        ...writeErrors,
      },
    }),
    async (c) => {
      const actor = c.get('actor');
      assertAdmin(actor);
      const { invite, token, url } = await createInvite(deps, actor.userId, c.req.valid('json'));
      const emailed = await sendInviteMail(deps, {
        to: invite.email,
        url,
        expiresAt: invite.expiresAt,
        invitedBy: actor.userId,
      });
      return c.json(
        {
          id: invite.id,
          email: invite.email,
          expiresAt: invite.expiresAt.toISOString(),
          usedAt: iso(invite.usedAt),
          createdAt: invite.createdAt.toISOString(),
          token,
          url,
          emailed,
        },
        201,
      );
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/admin/invites/{id}',
      tags: adminTag,
      security,
      summary: 'Revoke an unused invite',
      request: { params: z.object({ id: z.uuid() }) },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      assertAdmin(c.get('actor'));
      await revokeInvite(deps, c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/admin/users/{id}',
      tags: adminTag,
      security,
      summary: 'Delete a user',
      description:
        "Deletes the user's personal accounts, transactions, categories, currencies, budget, shares and keys, and removes their memberships. What they put into groups stays. A user who administers a group cannot be deleted until that group is. Transfers between a personal and a group account disappear with the personal account.",
      request: { params: z.object({ id: z.string().min(1).max(100) }) },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      await deleteUser(deps, c.get('actor'), c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/admin/users/{id}/password-reset',
      tags: adminTag,
      security,
      summary: 'Create a one-time password-reset link for a user',
      description:
        'Replaces any earlier unused link of that user. No email is sent; hand the url over yourself.',
      request: {
        params: z.object({ id: z.string().min(1).max(100) }),
        body: {
          required: false,
          content: {
            'application/json': {
              schema: z.object({
                expiresInHours: z
                  .number()
                  .int()
                  .min(1)
                  .max(24 * 7)
                  .optional(),
              }),
            },
          },
        },
      },
      responses: { 201: json(CreatedPasswordResetSchema, 'The one-time link'), ...writeErrors },
    }),
    async (c) => {
      const body = c.req.valid('json') as { expiresInHours?: number } | undefined;
      const userId = c.req.valid('param').id;
      const { info, email, token, url } = await createPasswordReset(
        deps,
        c.get('actor'),
        userId,
        body?.expiresInHours,
      );
      const emailed = await sendResetMail(deps, { userId, to: email, name: info.name, url });
      return c.json(
        {
          username: info.username,
          name: info.name,
          expiresAt: info.expiresAt.toISOString(),
          token,
          url,
          emailed,
        },
        201,
      );
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/admin/default-settings',
      tags: adminTag,
      security,
      responses: { 200: json(SettingsSchema, 'Defaults copied to new users'), ...authErrors },
    }),
    async (c) => {
      assertAdmin(c.get('actor'));
      return c.json(serializeSettings(await getDefaultSettings(deps.db)), 200);
    },
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/admin/default-settings',
      tags: adminTag,
      security,
      summary: 'Update defaults for new users (existing users are unaffected)',
      request: {
        body: { required: true, content: { 'application/json': { schema: SettingsPatchSchema } } },
      },
      responses: { 200: json(SettingsSchema, 'Defaults'), ...writeErrors },
    }),
    async (c) => {
      assertAdmin(c.get('actor'));
      return c.json(
        serializeSettings(await updateDefaultSettings(deps.db, c.req.valid('json'), deps.now())),
        200,
      );
    },
  );
}
