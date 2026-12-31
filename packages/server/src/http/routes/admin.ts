import type { AppDeps } from '../../context';
import { assertAdmin } from '../../authz';
import { sendInviteMail, sendResetMail } from '../../services/mail';
import { getDefaultSettings, updateDefaultSettings } from '../../services/settings';
import {
  createInvite,
  createPasswordReset,
  createUser,
  deleteUser,
  listInvites,
  listUsers,
  revokeInvite,
} from '../../services/users';
import {
  authErrors,
  json,
  lookupErrors,
  noContent,
  route,
  security,
  writeErrors,
  type App,
} from '../helpers';
import { serializeSettings, serializeUser } from '../serialize';
import {
  Instant,
  NewUserSchema,
  SettingsPatchSchema,
  SettingsSchema,
  UserSchema,
  z,
} from '../schemas';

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

export function registerAdminRoutes(app: App, deps: AppDeps): void {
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
