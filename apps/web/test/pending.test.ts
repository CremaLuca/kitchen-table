import { describe, expect, it } from 'vitest';
import type { QueuedWrite } from '../lib/offline';
import { overlayPending } from '../lib/pending';
import type { Transaction } from '../lib/types';

const stored = (id: string, occurredAt: string, extra: Partial<Transaction> = {}): Transaction => ({
  id,
  type: 'expense',
  occurredAt,
  currency: 'EUR',
  amount: '1000',
  name: null,
  notes: null,
  tags: [],
  accountId: 'a',
  destinationAccountId: null,
  fee: null,
  destinationCurrency: null,
  destinationAmount: null,
  rate: null,
  categoryId: null,
  repetitionId: null,
  occurrenceDate: null,
  detached: false,
  repeat: null,
  createdBy: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...extra,
});

const save = (id: string, occurredAt: string, amount: string, updatedAt?: string): QueuedWrite => ({
  id,
  userId: 'u',
  clientUpdatedAt: '2026-10-25T12:00:00.000Z',
  transaction: {
    type: 'expense',
    accountId: 'a',
    currency: 'EUR',
    amount,
    occurredAt,
    ...(updatedAt ? { updatedAt } : {}),
  },
});

const del = (id: string): QueuedWrite => ({
  id,
  userId: 'u',
  clientUpdatedAt: '2026-10-25T12:00:00.000Z',
  delete: true,
});

const day = { from: '2026-10-20', to: '2026-10-20' };
const options = { timeZone: 'UTC', range: day };

describe('overlayPending', () => {
  it('returns the list untouched without queued writes', () => {
    const items = [stored('a', '2026-10-20T10:00:00.000Z')];
    expect(overlayPending(items, [], options)).toBe(items);
  });

  it('hides a transaction deleted offline', () => {
    const items = [stored('a', '2026-10-20T10:00:00.000Z'), stored('b', '2026-10-20T09:00:00.000Z')];
    expect(overlayPending(items, [del('a')], options).map((t) => t.id)).toEqual(['b']);
  });

  it('shows an offline edit with its new values and the stored version it is based on', () => {
    const items = [stored('a', '2026-10-20T10:00:00.000Z')];
    const [tx] = overlayPending(items, [save('a', '2026-10-20T10:00:00.000Z', '2500')], options);
    expect(tx).toMatchObject({ id: 'a', amount: '2500', pending: 'edit' });
    expect(tx!.updatedAt).toBe('2026-10-01T00:00:00.000Z');
  });

  it('drops an edited transaction moved out of the window', () => {
    const items = [stored('a', '2026-10-20T10:00:00.000Z')];
    expect(overlayPending(items, [save('a', '2026-10-21T10:00:00.000Z', '1000')], options)).toEqual(
      [],
    );
  });

  it('adds a transaction created offline inside the window, newest first', () => {
    const items = [stored('a', '2026-10-20T08:00:00.000Z')];
    const out = overlayPending(
      items,
      [save('n', '2026-10-20T11:00:00.000Z', '300'), save('far', '2026-10-25T11:00:00.000Z', '1')],
      options,
    );
    expect(out.map((t) => [t.id, t.pending])).toEqual([
      ['n', 'new'],
      ['a', undefined],
    ]);
  });

  it('uses the user timezone for the window', () => {
    const out = overlayPending([], [save('n', '2026-10-20T23:30:00.000Z', '300')], {
      timeZone: 'Europe/Rome',
      range: { from: '2026-10-21', to: '2026-10-21' },
    });
    expect(out.map((t) => t.id)).toEqual(['n']);
  });

  it('adds no creates without a window (search)', () => {
    const out = overlayPending([], [save('n', '2026-10-20T11:00:00.000Z', '300')], {
      timeZone: 'UTC',
    });
    expect(out).toEqual([]);
  });
});
