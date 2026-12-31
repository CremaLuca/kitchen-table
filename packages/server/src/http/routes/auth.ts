import type { AppDeps } from '../../context';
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
}
