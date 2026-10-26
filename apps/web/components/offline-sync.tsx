'use client';

import { useQueryClient } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../lib/api';
import { flushQueue, pendingWrites, QUEUE_EVENT } from '../lib/offline';
import { keys, useAccounts, useCategories, useCurrencies, useMe, useSettings } from '../lib/queries';
import { notify } from '../lib/toast';

/** Registers the service worker, replays writes queued offline and shows the connection state. */
export function OfflineSync() {
  const t = useTranslations('offline');
  const client = useQueryClient();
  const userId = useMe().data?.id;
  // Warm the data the transaction form needs, so it also opens without a connection.
  useAccounts();
  useCategories();
  useCurrencies();
  useSettings();
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const flushing = useRef(false);

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      setPending((await pendingWrites(userId)).length);
    } catch {
      setPending(0);
    }
  }, [userId]);

  const flush = useCallback(async () => {
    if (!userId || flushing.current || !navigator.onLine) return;
    flushing.current = true;
    try {
      const summary = await flushQueue(userId, async (writes) => {
        const { results } = await unwrap(
          api.POST('/api/v1/sync/transactions', {
            body: {
              operations: writes.map((w) => ({
                id: w.id,
                clientUpdatedAt: w.clientUpdatedAt,
                ...(w.scope ? { scope: w.scope } : {}),
                ...(w.delete
                  ? { delete: true as const, ...(w.baseUpdatedAt ? { baseUpdatedAt: w.baseUpdatedAt } : {}) }
                  : { transaction: w.transaction }),
              })),
            },
          }),
        );
        return results;
      });
      if (summary.settled > 0) {
        await client.invalidateQueries({ queryKey: keys.data });
        notify('offline.synced');
        if (summary.superseded > 0) notify('offline.superseded');
        if (summary.conflicts > 0) notify('offline.conflicts');
        if (summary.rejected > 0) notify('offline.rejected');
      }
    } catch {
      // Still offline or the server is down: the writes stay queued for the next try.
    } finally {
      flushing.current = false;
      await refresh();
    }
  }, [userId, client, refresh]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const goOnline = () => {
      setOnline(true);
      void flush();
    };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener(QUEUE_EVENT, refresh);
    void refresh();
    void flush();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener(QUEUE_EVENT, refresh);
    };
  }, [flush, refresh]);

  if (online && pending === 0) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-14 z-30 flex items-center justify-center gap-2 bg-muted px-3 py-1 text-xs"
    >
      <WifiOff className="size-3.5" aria-hidden />
      {online ? t('syncing', { count: pending }) : t('offline', { count: pending })}
    </div>
  );
}
