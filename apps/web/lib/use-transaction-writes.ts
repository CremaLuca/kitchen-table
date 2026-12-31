import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from './api';
import { isOfflineError, queueWrite } from './offline';
import type { PendingTransaction } from './pending';
import { keys, useInvalidateTransactions } from './queries';
import { notify } from './toast';
import type { Scope, TransactionInput } from './types';

/** Save and delete of one transaction; without a connection the write is queued on this device. */
export function useTransactionWrites({
  id,
  transaction,
  buildInput,
  onDone,
}: {
  id: string;
  transaction: PendingTransaction | undefined;
  buildInput: (scope?: Scope) => TransactionInput;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const invalidate = useInvalidateTransactions();

  const onSuccess = async ({ queued }: { queued: boolean }) => {
    if (queued) notify('offline.queued');
    else await invalidate();
    onDone();
  };
  const offlineUserId = () => client.getQueryData<{ id: string }>(keys.me)?.id;

  const save = useMutation({
    mutationFn: async (scope?: Scope) => {
      const body = buildInput(scope);
      try {
        await unwrap(
          api.PUT('/api/v1/transactions/{id}', {
            params: { path: { id }, query: scope ? { scope } : {} },
            body,
          }),
        );
        return { queued: false };
      } catch (error) {
        // Without a connection the write waits on this device and is replayed later.
        const userId = offlineUserId();
        if (!userId || !isOfflineError(error)) throw error;
        await queueWrite({
          id,
          userId,
          clientUpdatedAt: new Date().toISOString(),
          ...(scope ? { scope } : {}),
          transaction: body,
        });
        return { queued: true };
      }
    },
    onSuccess,
  });

  const remove = useMutation({
    mutationFn: async (scope?: Scope) => {
      try {
        await unwrap(
          api.DELETE('/api/v1/transactions/{id}', {
            params: { path: { id }, query: scope ? { scope } : {} },
          }),
        );
        return { queued: false };
      } catch (error) {
        const userId = offlineUserId();
        if (!userId || !transaction || !isOfflineError(error)) throw error;
        await queueWrite({
          id,
          userId,
          clientUpdatedAt: new Date().toISOString(),
          ...(scope ? { scope } : {}),
          delete: true,
          ...(transaction.pending === 'new' ? {} : { baseUpdatedAt: transaction.updatedAt }),
        });
        return { queued: true };
      }
    },
    onSuccess,
  });

  return { save, remove };
}
