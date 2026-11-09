'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { keys, useSettings } from '../../lib/queries';
import { Button } from '../ui/button';
import { ErrorText } from '../ui/field';
import {
  NOTIFICATION_KINDS,
  NotificationKindFields,
  Section,
  useSaveSettings,
  type NotificationKinds,
} from './profile';

/** `pushManager.subscribe` wants the VAPID key as bytes. */
function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = base64Url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(base64Url.length / 4) * 4, '=');
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const pushSupported = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export function NotificationsSection() {
  const t = useTranslations('notifications');
  const locale = useLocale();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [subscribed, setSubscribed] = useState(false);
  const [supported, setSupported] = useState(false);
  const [denied, setDenied] = useState(false);

  const config = useQuery({
    queryKey: keys.pushConfig,
    queryFn: () => unwrap(api.GET('/api/v1/push/config')),
    staleTime: 300_000,
  });
  const list = useQuery({
    queryKey: keys.notifications,
    queryFn: () => unwrap(api.GET('/api/v1/notifications')),
  });

  useEffect(() => {
    const ok = pushSupported();
    setSupported(ok);
    if (!ok) return;
    void navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setSubscribed(sub !== null))
      .catch(() => undefined);
  }, []);

  const enable = useMutation({
    mutationFn: async () => {
      const publicKey = config.data?.publicKey;
      if (!publicKey) return;
      if ((await Notification.requestPermission()) !== 'granted') {
        setDenied(true);
        return;
      }
      setDenied(false);
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      });
      const json = sub.toJSON();
      await unwrap(
        api.PUT('/api/v1/push/subscriptions', {
          body: {
            endpoint: sub.endpoint,
            keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
          },
        }),
      );
      setSubscribed(true);
    },
  });

  const disable = useMutation({
    mutationFn: async () => {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      await unwrap(
        api.DELETE('/api/v1/push/subscriptions', { params: { query: { endpoint: sub.endpoint } } }),
      );
      await sub.unsubscribe();
      setSubscribed(false);
    },
  });

  const settings = useSettings();
  const saveSettings = useSaveSettings();
  const sendTest = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/push/test')),
  });

  const markRead = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/notifications/read')),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.notifications }),
  });

  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
  const items = list.data ?? [];

  return (
    <Section title={t('title')}>
      {!config.data?.enabled ? (
        <p className="text-sm text-muted-foreground">{t('notConfigured')}</p>
      ) : !supported ? (
        <p className="text-sm text-muted-foreground">{t('unsupported')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">{subscribed ? t('on') : t('off')}</p>
          {denied && (
            <p role="alert" className="text-sm">
              {t('denied')}
            </p>
          )}
          <Button
            variant="outline"
            className="self-start"
            disabled={enable.isPending || disable.isPending}
            onClick={() => (subscribed ? disable.mutate() : enable.mutate())}
          >
            {subscribed ? t('disable') : t('enable')}
          </Button>
          <ErrorText message={errorText(enable.error ?? disable.error)} />
          {subscribed && (
            <>
              <Button
                variant="outline"
                className="self-start"
                disabled={sendTest.isPending}
                onClick={() => sendTest.mutate()}
              >
                {t('test')}
              </Button>
              {sendTest.data && (
                <p role="status" className="text-sm">
                  {t('testSent', { count: sendTest.data.sent })}
                </p>
              )}
              <ErrorText message={errorText(sendTest.error)} />
            </>
          )}
        </div>
      )}

      {config.data?.enabled && settings.data && (
        <>
          <NotificationKindFields
            draft={
              Object.fromEntries(
                NOTIFICATION_KINDS.map((k) => [k, settings.data[k]]),
              ) as NotificationKinds
            }
            disabled={saveSettings.isPending}
            onChange={(next) => saveSettings.mutate(next)}
          />
          <ErrorText message={errorText(saveSettings.error)} />
        </>
      )}

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-muted-foreground">{t('recent')}</h3>
        {items.some((n) => n.readAt === null) && (
          <Button variant="ghost" onClick={() => markRead.mutate()} disabled={markRead.isPending}>
            {t('markRead')}
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {items.slice(0, 20).map((n) => (
            <li key={n.id} className={n.readAt === null ? 'font-medium' : 'text-muted-foreground'}>
              <p>{n.title}</p>
              <p className="text-xs">
                {n.body} · {date(n.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
