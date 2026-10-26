import type { AppDeps } from '../../context';
import { deleteShare, listShares, putShare, type ShareDto } from '../../services/shares';
import { json, lookupErrors, noContent, route, security, writeErrors, type App } from '../helpers';
import { Instant, Uuid, z } from '../schemas';

const ShareSchema = z
  .object({
    userId: z.string(),
    username: z.string().nullable(),
    name: z.string(),
    accountIds: z.array(Uuid).nullable().openapi({
      description: 'null = all your accounts, including ones you create later',
    }),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .openapi('Share');

const serializeShare = (s: ShareDto) => ({
  ...s,
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
});

export function registerShares(app: App, deps: AppDeps): void {
  const tags = ['Sharing'];
  const params = z.object({ recipientId: z.string().min(1).max(100) });

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/shares',
      tags,
      security,
      summary: 'Accounts you share read-only with other users',
      responses: { 200: json(z.array(ShareSchema), 'Your outgoing shares'), ...lookupErrors },
    }),
    async (c) => c.json((await listShares(deps, c.get('actor'))).map(serializeShare), 200),
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/shares/{recipientId}',
      tags,
      security,
      summary: 'Share some or all of your personal accounts with a user (read-only)',
      description:
        'Replaces any earlier share with that user. Find the user with `POST /users/lookup`. Group accounts cannot be shared this way; use group membership.',
      request: {
        params,
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({ accountIds: z.array(Uuid).max(500).nullable() }),
            },
          },
        },
      },
      responses: { 200: json(ShareSchema, 'The share'), ...writeErrors },
    }),
    async (c) =>
      c.json(
        serializeShare(
          await putShare(deps, c.get('actor'), c.req.valid('param').recipientId, c.req.valid('json')),
        ),
        200,
      ),
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/shares/{recipientId}',
      tags,
      security,
      summary: 'Stop sharing; the recipient loses access on their next request',
      request: { params },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      await deleteShare(deps, c.get('actor'), c.req.valid('param').recipientId);
      return c.body(null, 204);
    },
  );
}
