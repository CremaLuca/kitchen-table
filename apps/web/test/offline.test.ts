import { describe, expect, it, vi } from 'vitest';
import {
  flushQueue,
  isOfflineError,
  pendingWrites,
  queueWrite,
  type QueuedWrite,
  type QueueStore,
} from '../lib/offline';

function memoryStore(): QueueStore {
  const rows = new Map<string, QueuedWrite>();
  return {
    put: async (item) => void rows.set(item.id, item),
    all: async () => [...rows.values()],
    remove: async (ids) => ids.forEach((id) => rows.delete(id)),
    clear: async () => rows.clear(),
  };
}

const write = (id: string, at: string, userId = 'u1'): QueuedWrite => ({
  id,
  userId,
  clientUpdatedAt: at,
  transaction: {
    type: 'expense',
    accountId: 'a',
    currency: 'EUR',
    amount: '100',
    occurredAt: '2026-10-20T10:00:00Z',
  },
});

describe('offline queue', () => {
  it('keeps one write per transaction, the latest, in the order they were made', async () => {
    const store = memoryStore();
    await queueWrite(write('b', '2026-10-25T10:02:00Z'), store);
    await queueWrite(write('a', '2026-10-25T10:01:00Z'), store);
    await queueWrite({ ...write('b', '2026-10-25T10:03:00Z'), scope: 'all' }, store);
    const pending = await pendingWrites('u1', store);
    expect(pending.map((w) => [w.id, w.clientUpdatedAt])).toEqual([
      ['a', '2026-10-25T10:01:00Z'],
      ['b', '2026-10-25T10:03:00Z'],
    ]);
  });

  it('never replays the writes of another user', async () => {
    const store = memoryStore();
    await queueWrite(write('a', '2026-10-25T10:01:00Z', 'u1'), store);
    await queueWrite(write('b', '2026-10-25T10:01:00Z', 'u2'), store);
    const send = vi.fn(async (ws: QueuedWrite[]) =>
      ws.map((w) => ({ id: w.id, status: 'created' as const })),
    );
    await flushQueue('u1', send, store);
    expect(send.mock.calls[0]![0].map((w) => w.id)).toEqual(['a']);
    expect((await store.all()).map((w) => w.id)).toEqual(['b']);
  });

  it('drops answered writes and summarizes the outcomes', async () => {
    const store = memoryStore();
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      await queueWrite(write(id, `2026-10-25T10:0${id.charCodeAt(0) - 96}:00Z`), store);
    }
    const statuses = ['created', 'updated', 'superseded', 'conflict', 'rejected'] as const;
    const summary = await flushQueue(
      'u1',
      async (ws) => ws.map((w, i) => ({ id: w.id, status: statuses[i]! })),
      store,
    );
    expect(summary).toEqual({ settled: 5, applied: 2, superseded: 1, conflicts: 1, rejected: 1 });
    expect(await store.all()).toEqual([]);
  });

  it('keeps everything queued when the connection drops', async () => {
    const store = memoryStore();
    await queueWrite(write('a', '2026-10-25T10:01:00Z'), store);
    await expect(
      flushQueue(
        'u1',
        async () => {
          throw new TypeError('Failed to fetch');
        },
        store,
      ),
    ).rejects.toThrow(TypeError);
    expect((await store.all()).map((w) => w.id)).toEqual(['a']);
  });

  it('sends large queues in batches of 100', async () => {
    const store = memoryStore();
    for (let i = 0; i < 250; i += 1) {
      await queueWrite(
        write(`id-${i}`, new Date(Date.UTC(2026, 9, 25, 10, 0, i)).toISOString()),
        store,
      );
    }
    const sizes: number[] = [];
    await flushQueue(
      'u1',
      async (ws) => {
        sizes.push(ws.length);
        return ws.map((w) => ({ id: w.id, status: 'created' as const }));
      },
      store,
    );
    expect(sizes).toEqual([100, 100, 50]);
  });

  it('keeps a delete queued in place of an earlier edit and replays it', async () => {
    const store = memoryStore();
    await queueWrite(write('a', '2026-10-25T10:01:00Z'), store);
    await queueWrite(
      {
        id: 'a',
        userId: 'u1',
        clientUpdatedAt: '2026-10-25T10:02:00Z',
        delete: true,
        baseUpdatedAt: '2026-10-20T00:00:00Z',
      },
      store,
    );
    const send = vi.fn(async (ws: QueuedWrite[]) =>
      ws.map((w) => ({ id: w.id, status: 'deleted' as const })),
    );
    const summary = await flushQueue('u1', send, store);
    expect(send.mock.calls[0]![0]).toHaveLength(1);
    expect(send.mock.calls[0]![0][0]).toMatchObject({ delete: true, baseUpdatedAt: '2026-10-20T00:00:00Z' });
    expect(summary).toMatchObject({ settled: 1, applied: 1 });
    expect(await store.all()).toEqual([]);
  });

  it('tells a lost connection from a server answer', () => {
    expect(isOfflineError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isOfflineError(new Error('boom'))).toBe(false);
  });
});
