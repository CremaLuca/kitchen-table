import type { AppDeps } from '../../context';
import {
  listNotifications,
  markNotificationsRead,
  removeSubscription,
  saveSubscription,
  sendTestNotification,
  NOTIFICATION_TYPES,
} from '../../services/notifications';
import { json, lookupErrors, noContent, route, security, writeErrors, type App } from '../helpers';
import { Instant, Uuid, z } from '../schemas';

const NotificationSchema = z
  .object({
    id: Uuid,
    type: z.enum(NOTIFICATION_TYPES),
    title: z.string(),
    body: z.string(),
    url: z.string().openapi({ description: 'App path (or link) the notification leads to' }),
    readAt: Instant.nullable(),
    createdAt: Instant,
  })
  .openapi('Notification');

const PushConfigSchema = z
  .object({
    enabled: z.boolean(),
    publicKey: z
      .string()
      .nullable()
      .openapi({ description: 'VAPID key for `pushManager.subscribe`' }),
  })
  .openapi('PushConfig');

const SubscriptionSchema = z
  .object({
    endpoint: z.url().max(2000),
    keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  })
  .openapi('PushSubscription');

export function registerNotifications(app: App, deps: AppDeps): void {
  const tags = ['Notifications'];

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/push/config',
      tags,
      security,
      summary: 'Whether web push is available and the key to subscribe with',
      responses: { 200: json(PushConfigSchema, 'Push configuration'), ...lookupErrors },
    }),
    async (c) =>
      c.json({ enabled: deps.push !== null, publicKey: deps.push?.publicKey ?? null }, 200),
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/push/subscriptions',
      tags,
      security,
      summary: 'Register this device for push notifications',
      description:
        'Idempotent by endpoint. Push needs HTTPS (localhost excepted) and VAPID keys on the server.',
      request: {
        body: { required: true, content: { 'application/json': { schema: SubscriptionSchema } } },
      },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      const { endpoint, keys } = c.req.valid('json');
      await saveSubscription(deps, c.get('actor').userId, { endpoint, ...keys });
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/push/subscriptions',
      tags,
      security,
      summary: 'Stop push notifications on this device',
      request: { query: z.object({ endpoint: z.url().max(2000) }) },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      await removeSubscription(deps, c.get('actor').userId, c.req.valid('query').endpoint);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/push/test',
      tags,
      security,
      summary: 'Send a test push notification to all your devices',
      description:
        'Not stored in the inbox. Fails with 422 when push is not configured, no device is subscribed, or no delivery succeeded.',
      responses: { 200: json(z.object({ sent: z.number().int() }), 'Devices reached'), ...writeErrors },
    }),
    async (c) => c.json(await sendTestNotification(deps, c.get('actor').userId), 200),
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/notifications',
      tags,
      security,
      summary: 'Your latest notifications, newest first',
      responses: { 200: json(z.array(NotificationSchema), 'Notifications'), ...lookupErrors },
    }),
    async (c) =>
      c.json(
        (await listNotifications(deps, c.get('actor').userId)).map((n) => ({
          ...n,
          readAt: n.readAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
        })),
        200,
      ),
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/notifications/read',
      tags,
      security,
      summary: 'Mark all your notifications as read',
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      await markNotificationsRead(deps, c.get('actor').userId);
      return c.body(null, 204);
    },
  );
}
