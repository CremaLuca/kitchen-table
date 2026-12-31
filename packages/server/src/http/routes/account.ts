import { sql } from 'drizzle-orm';
import type { AppDeps } from '../../context';
import { createApiKey, listApiKeys, revokeApiKey } from '../../services/apikeys';
import { getUserSettings, updateUserSettings } from '../../services/settings';
import { getUser } from '../../services/users';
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
import { serializeApiKey, serializeSettings, serializeUser } from '../serialize';
import {
  ApiKeySchema,
  ErrorSchema,
  SettingsPatchSchema,
  SettingsSchema,
  UserSchema,
  z,
} from '../schemas';

/** Health check and the signed-in user's own profile, settings and API keys. */
export function registerAccountRoutes(app: App, deps: AppDeps): void {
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
}
