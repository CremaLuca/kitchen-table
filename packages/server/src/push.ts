import webpush from 'web-push';
import type { AppConfig } from './config';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Thrown by a sender when the push service reports the subscription as gone. */
export class SubscriptionGoneError extends Error {}

export interface PushSender {
  readonly publicKey: string;
  /** `payload` is a JSON string the service worker shows. */
  send(target: PushTarget, payload: string): Promise<void>;
}

/** VAPID web push sender, or null when no keys are configured. */
export function createPushSender(config: AppConfig): PushSender | null {
  const push = config.push;
  if (!push) return null;
  return {
    publicKey: push.publicKey,
    async send(target, payload) {
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          payload,
          {
            vapidDetails: {
              subject: push.subject,
              publicKey: push.publicKey,
              privateKey: push.privateKey,
            },
            TTL: 3600,
            timeout: 5000,
          },
        );
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) throw new SubscriptionGoneError('subscription gone');
        throw err;
      }
    },
  };
}
