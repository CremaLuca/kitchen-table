import type { TransactionInput } from './types';

interface QueuedBase {
  id: string;
  userId: string;
  /** When the user made the change; decides last-write-wins on group transactions. */
  clientUpdatedAt: string;
  scope?: 'this' | 'future' | 'all';
}

export interface QueuedSave extends QueuedBase {
  transaction: TransactionInput;
  delete?: undefined;
}

export interface QueuedDelete extends QueuedBase {
  delete: true;
  /** `updatedAt` the user last saw; absent for a transaction that never reached the server. */
  baseUpdatedAt?: string;
  transaction?: undefined;
}

/** A transaction create, edit or delete made while offline, waiting to be replayed. One per transaction id. */
export type QueuedWrite = QueuedSave | QueuedDelete;

export interface QueueStore {
  put(item: QueuedWrite): Promise<void>;
  all(): Promise<QueuedWrite[]>;
  remove(ids: string[]): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'kitchen-table-offline';
const STORE = 'queue';
export const QUEUE_EVENT = 'kitchen-table:queue-changed';

const wrap = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function inStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await wrap(run(db.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    db.close();
  }
}

export const indexedDbStore: QueueStore = {
  put: async (item) => void (await inStore('readwrite', (s) => s.put(item))),
  all: () => inStore('readonly', (s) => s.getAll() as IDBRequest<QueuedWrite[]>),
  remove: async (ids) => {
    for (const id of ids) await inStore('readwrite', (s) => s.delete(id));
  },
  clear: async () => void (await inStore('readwrite', (s) => s.clear())),
};

const changed = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(QUEUE_EVENT));
};

/** Queues a write; a later write to the same transaction replaces the earlier one. */
export async function queueWrite(item: QueuedWrite, store: QueueStore = indexedDbStore) {
  await store.put(item);
  changed();
}

export async function pendingWrites(userId: string, store: QueueStore = indexedDbStore) {
  return (await store.all())
    .filter((w) => w.userId === userId)
    .sort((a, b) => a.clientUpdatedAt.localeCompare(b.clientUpdatedAt));
}

export type SyncStatus =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'superseded'
  | 'conflict'
  | 'rejected';

export interface SyncSummary {
  /** Operations the server settled, whatever the outcome. */
  settled: number;
  applied: number;
  /** Lost against a newer change to a group transaction. */
  superseded: number;
  /** Personal transactions changed elsewhere; the stored version was kept. */
  conflicts: number;
  rejected: number;
}

const BATCH = 100;

/**
 * Sends the queued writes of a user through `send` (one call per batch of up to 100) and drops
 * the ones the server answered. A thrown error (offline) keeps the rest queued.
 */
export async function flushQueue(
  userId: string,
  send: (writes: QueuedWrite[]) => Promise<{ id: string; status: SyncStatus }[]>,
  store: QueueStore = indexedDbStore,
): Promise<SyncSummary> {
  const summary: SyncSummary = { settled: 0, applied: 0, superseded: 0, conflicts: 0, rejected: 0 };
  const writes = await pendingWrites(userId, store);
  try {
    for (let i = 0; i < writes.length; i += BATCH) {
      const results = await send(writes.slice(i, i + BATCH));
      await store.remove(results.map((r) => r.id));
      for (const r of results) {
        summary.settled += 1;
        if (r.status === 'created' || r.status === 'updated' || r.status === 'deleted') {
          summary.applied += 1;
        } else if (r.status === 'superseded') summary.superseded += 1;
        else if (r.status === 'conflict') summary.conflicts += 1;
        else summary.rejected += 1;
      }
    }
  } finally {
    if (summary.settled > 0) changed();
  }
  return summary;
}

/** A failed fetch (no connection) surfaces as a TypeError; server answers never do. */
export const isOfflineError = (error: unknown): boolean =>
  error instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);

/** Forget everything tied to the signed-in user: queued writes and the service worker's data cache. */
export async function clearOfflineData(store: QueueStore = indexedDbStore): Promise<void> {
  try {
    await store.clear();
  } catch {
    // No IndexedDB (private mode, tests): nothing to clear.
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    reg?.active?.postMessage({ type: 'clear-data' });
  }
  changed();
}
