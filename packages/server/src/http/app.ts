import { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { eq } from 'drizzle-orm';
import { loadActor } from '../authz';
import type { AppDeps } from '../context';
import { user } from '../db/auth-schema';
import { toAppError, UnauthorizedError } from '../errors';
import { registerAccountRoutes } from './routes/account';
import { registerAdminRoutes } from './routes/admin';
import { registerAuthRoutes } from './routes/auth';
import { registerGroups } from './routes/groups';
import { registerLinkRoutes } from './routes/links';
import { registerNotifications } from './routes/notifications';
import { registerReference } from './routes/reference';
import { registerReports } from './routes/reports';
import { registerShares } from './routes/shares';
import { registerSync } from './routes/sync';
import { registerTransactions } from './routes/transactions';
import { assertSameOrigin, type AppEnv } from './helpers';

const PUBLIC_PATHS = [
  /^\/api\/v1\/health$/,
  /^\/api\/v1\/openapi\.json$/,
  /^\/api\/v1\/invites\//,
  /^\/api\/v1\/password-resets\//,
  /^\/api\/v1\/auth\/login$/,
  /^\/api\/v1\/auth\/providers$/,
];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function authenticate(deps: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (PUBLIC_PATHS.some((re) => re.test(c.req.path))) return next();

    let userId: string | undefined;
    const header = c.req.header('authorization');
    if (header) {
      const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
      if (!token) throw new UnauthorizedError('Expected "Authorization: Bearer <api key>"');
      const result = await deps.auth.api.verifyApiKey({ body: { key: token } }).catch(() => null);
      if (!result?.valid || !result.key) throw new UnauthorizedError('Invalid or revoked API key');
      userId = result.key.referenceId;
    } else {
      const session = await deps.auth.api.getSession({ headers: c.req.raw.headers });
      userId = session?.user.id;
      // Cookie-authenticated writes must come from our own origin (CSRF defence in depth).
      if (userId && !SAFE_METHODS.has(c.req.method)) {
        assertSameOrigin(c.req.header('origin'), deps.config.publicUrl);
      }
    }
    if (!userId) throw new UnauthorizedError();

    const [u] = await deps.db
      .select({ isAdmin: user.isAdmin })
      .from(user)
      .where(eq(user.id, userId));
    if (!u) throw new UnauthorizedError();
    c.set('actor', await loadActor(deps.db, userId, Boolean(u.isAdmin)));
    await next();
  };
}

export function createApp(deps: AppDeps): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          { code: 'validation_error', message: 'Invalid request', details: result.error.issues },
          400,
        );
      }
    },
  });

  app.onError((err, c) => {
    const e = toAppError(err);
    if (e.status === 500) deps.logger.error({ err }, 'unhandled error');
    return c.json(
      {
        code: e.code,
        message: e.message,
        ...(e.details !== undefined ? { details: e.details } : {}),
      },
      e.status,
    );
  });
  app.notFound((c) => c.json({ code: 'not_found', message: 'Route not found' }, 404));

  app.use('*', async (c, next) => {
    const started = Date.now();
    await next();
    deps.logger.debug(
      { method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - started },
      'request',
    );
  });

  // Better Auth owns /api/auth/*; direct password signup is not public.
  app.all('/api/auth/*', async (c) => {
    if (c.req.path.startsWith('/api/auth/sign-up')) {
      return c.json({ code: 'not_found', message: 'Route not found' }, 404);
    }
    const config = deps.config.oidcProvider;
    const callback = config && c.req.path === `/api/auth/callback/${config.id}`;
    const signIn = config && c.req.path === '/api/auth/sign-in/social';
    if (signIn && c.req.method === 'POST') {
      let body: unknown;
      try {
        body = await c.req.raw.clone().json();
      } catch {
        return c.json({ code: 'validation_error', message: 'Invalid request' }, 400);
      }
      if (!body || typeof body !== 'object' || 'idToken' in body) {
        return c.json(
          { code: 'validation_error', message: 'Use the authorization code flow' },
          400,
        );
      }
    }
    const issuerMatches = async () => {
      const context = await deps.auth.$context;
      return (
        context.socialProviders.find((provider) => provider.id === config?.id)?.issuer ===
        config?.issuer
      );
    };
    if (callback && !(await issuerMatches())) {
      deps.logger.error('OIDC discovery issuer does not match configured issuer');
      return c.json(
        { code: 'invalid_oidc_issuer', message: 'Identity provider is unavailable' },
        503,
      );
    }
    const response = await deps.auth.handler(c.req.raw);
    if (signIn && response.ok && !(await issuerMatches())) {
      deps.logger.error('OIDC discovery issuer does not match configured issuer');
      return c.json(
        { code: 'invalid_oidc_issuer', message: 'Identity provider is unavailable' },
        503,
      );
    }
    return response;
  });

  app.use('/api/v1/*', authenticate(deps));

  registerAuthRoutes(app, deps);
  registerAccountRoutes(app, deps);
  registerLinkRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerReference(app, deps);
  registerGroups(app, deps);
  registerShares(app, deps);
  registerNotifications(app, deps);
  registerTransactions(app, deps);
  registerSync(app, deps);
  registerReports(app, deps);

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    description: 'Per-user API key created at POST /api/v1/api-keys',
  });
  app.doc31('/api/v1/openapi.json', openApiConfig);

  return app;
}

export const openApiConfig = {
  openapi: '3.1.0' as const,
  info: {
    title: 'Kitchen table API',
    version: '1.0.0',
    description:
      'Amounts are integer strings in minor units plus a currency code. Timestamps are ISO 8601 with offset.',
  },
};
