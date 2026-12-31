import type { AppDeps } from '../../context';
import {
  acceptInvite,
  assertUsername,
  completePasswordReset,
  inspectInvite,
  inspectPasswordReset,
} from '../../services/users';
import { json, route, type App } from '../helpers';
import { serializeUser } from '../serialize';
import { ErrorSchema, Instant, NewUserSchema, UserSchema, z } from '../schemas';

/** Public one-time link flows: invites and password resets. */
export function registerLinkRoutes(app: App, deps: AppDeps): void {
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

  // Password-reset links are created by the administrator.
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
}
