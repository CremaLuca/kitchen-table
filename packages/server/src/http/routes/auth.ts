import { and, eq, isNotNull } from 'drizzle-orm';
import { oidcAccountBelongsToIssuer } from '../../auth/auth';
import type { AppDeps } from '../../context';
import { account } from '../../db/auth-schema';
import { TooManyRequestsError, UnauthorizedError, ValidationError } from '../../errors';
import { getUser } from '../../services/users';
import {
  assertSameOrigin,
  authErrors,
  json,
  route,
  security,
  writeErrors,
  type App,
} from '../helpers';
import { serializeUser } from '../serialize';
import { ErrorSchema, UserSchema, z } from '../schemas';

const LoginSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(128),
});
const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

/** Cookie-session auth for the web UI; API clients use bearer keys instead. */
export function registerAuthRoutes(app: App, deps: AppDeps): void {
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/auth/providers',
      tags: ['Auth'],
      summary: 'Available identity providers',
      responses: {
        200: json(z.array(z.object({ id: z.string(), name: z.string() })), 'OIDC providers'),
      },
    }),
    (c) => {
      const provider = deps.config.oidcProvider;
      return c.json(provider ? [{ id: provider.id, name: provider.name }] : [], 200);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/auth/methods',
      tags: ['Auth'],
      security,
      summary: 'Available sign-in methods for the current user',
      responses: {
        200: json(z.object({ hasPassword: z.boolean() }), 'Sign-in methods'),
        ...authErrors,
      },
    }),
    async (c) => {
      const [credential] = await deps.db
        .select({ id: account.id })
        .from(account)
        .where(
          and(
            eq(account.userId, c.get('actor').userId),
            eq(account.providerId, 'credential'),
            isNotNull(account.password),
          ),
        );
      return c.json({ hasPassword: Boolean(credential) }, 200);
    },
  );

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
      path: '/api/v1/auth/provider-logout',
      tags: ['Auth'],
      security,
      summary: 'End the session and return an optional identity-provider logout URL',
      responses: {
        200: json(z.object({ url: z.string().nullable() }), 'Local session ended'),
        ...authErrors,
      },
    }),
    async (c) => {
      const current = await deps.auth.api.getSession({ headers: c.req.raw.headers });
      if (!current) throw new UnauthorizedError('A cookie session is required');
      let url: string | null = null;
      const configured = deps.config.oidcProvider;
      if (
        configured &&
        current.session.loginProvider === JSON.stringify([configured.id, configured.issuer])
      ) {
        const linkedAccounts = await deps.db
          .select({ idToken: account.idToken, accountId: account.accountId })
          .from(account)
          .where(and(eq(account.userId, current.user.id), eq(account.providerId, configured.id)));
        const linked = linkedAccounts.find((item) =>
          oidcAccountBelongsToIssuer(item.accountId, configured.issuer),
        );
        const authContext = await deps.auth.$context;
        const provider = authContext.socialProviders.find((p) => p.id === configured.id);
        if (linked && provider?.createEndSessionURL) {
          try {
            const endSession = await provider.createEndSessionURL({
              idToken: linked.idToken ?? undefined,
              postLogoutRedirectURI: `${deps.config.publicUrl}/login`,
            });
            if (endSession && ['http:', 'https:'].includes(endSession.protocol)) {
              url = endSession.toString();
            } else if (endSession) {
              deps.logger.warn(
                'OIDC provider returned an invalid logout URL; ending local session',
              );
            }
          } catch (err) {
            deps.logger.warn({ err }, 'OIDC provider logout unavailable; ending local session');
          }
        }
      }
      const { headers } = await deps.auth.api.signOut({
        headers: c.req.raw.headers,
        body: { disableRedirect: true },
        returnHeaders: true,
      });
      for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true });
      return c.json({ url }, 200);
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
}
