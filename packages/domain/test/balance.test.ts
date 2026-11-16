import { describe, expect, it } from 'vitest';
import {
  FEES_KEY,
  balanceEffects,
  buildCalendar,
  categoryStatistics,
  computeBalances,
  dailyTotals,
  netWorth,
  statisticsTransactionIds,
  type TransactionRecord,
} from '../src';

const at = (iso: string) => new Date(iso);
const tx = (
  p: Partial<TransactionRecord> & Pick<TransactionRecord, 'id' | 'type'>,
): TransactionRecord => ({
  occurredAt: at('2026-10-10T10:00:00Z'),
  currency: 'EUR',
  amount: 1000n,
  accountId: 'a1',
  ...p,
});

describe('balanceEffects', () => {
  it('expense/earning/adjustment', () => {
    expect(balanceEffects(tx({ id: '1', type: 'expense' }))).toEqual([
      { accountId: 'a1', currency: 'EUR', delta: -1000n },
    ]);
    expect(balanceEffects(tx({ id: '1', type: 'earning' }))).toEqual([
      { accountId: 'a1', currency: 'EUR', delta: 1000n },
    ]);
    expect(balanceEffects(tx({ id: '1', type: 'adjustment', amount: -250n }))).toEqual([
      { accountId: 'a1', currency: 'EUR', delta: -250n },
    ]);
  });

  it('transfer takes amount+fee from source and amount to destination', () => {
    expect(
      balanceEffects(tx({ id: '1', type: 'transfer', destinationAccountId: 'a2', fee: 50n })),
    ).toEqual([
      { accountId: 'a1', currency: 'EUR', delta: -1050n },
      { accountId: 'a2', currency: 'EUR', delta: 1000n },
    ]);
  });

  it('conversion touches two currencies on one account', () => {
    expect(
      balanceEffects(
        tx({ id: '1', type: 'conversion', destinationCurrency: 'USD', destinationAmount: 1085n }),
      ),
    ).toEqual([
      { accountId: 'a1', currency: 'EUR', delta: -1000n },
      { accountId: 'a1', currency: 'USD', delta: 1085n },
    ]);
  });
});

describe('computeBalances', () => {
  const txs = [
    tx({ id: '1', type: 'adjustment', amount: 100_000n, occurredAt: at('2026-10-01T00:00:00Z') }),
    tx({ id: '2', type: 'expense', occurredAt: at('2026-10-10T10:00:00Z') }),
    tx({ id: '3', type: 'earning', amount: 5000n, occurredAt: at('2026-11-01T10:00:00Z') }),
    tx({
      id: '4',
      type: 'transfer',
      destinationAccountId: 'a2',
      fee: 10n,
      occurredAt: at('2026-10-12T10:00:00Z'),
    }),
  ];

  it('separates current from projected', () => {
    const current = computeBalances(txs, at('2026-10-25T12:00:00Z'));
    expect(current.get('a1')?.get('EUR')).toBe(100_000n - 1000n - 1010n);
    expect(current.get('a2')?.get('EUR')).toBe(1000n);
    const projected = computeBalances(txs, at('2026-11-30T00:00:00Z'));
    expect(projected.get('a1')?.get('EUR')).toBe(100_000n - 1000n - 1010n + 5000n);
  });

  it('net worth is one total per currency', () => {
    const b = computeBalances(txs, at('2026-10-25T12:00:00Z'));
    expect(netWorth(b)).toEqual({ EUR: 100_000n - 1000n - 1010n + 1000n });
    expect(netWorth(b, new Set(['a2']))).toEqual({ EUR: 1000n });
  });
});

describe('dailyTotals', () => {
  it('buckets per local day, per currency, excluding adjustments/conversions/transfer principal', () => {
    const rows = [
      tx({ id: '1', type: 'expense', occurredAt: at('2026-10-10T22:30:00Z') }), // Oct 11 in Rome
      tx({ id: '2', type: 'earning', amount: 300n, currency: 'USD' }),
      tx({ id: '3', type: 'adjustment' }),
      tx({ id: '4', type: 'conversion', destinationCurrency: 'USD', destinationAmount: 1n }),
      tx({ id: '5', type: 'transfer', destinationAccountId: 'a2', fee: 25n }),
    ];
    const days = dailyTotals(rows, 'Europe/Rome');
    expect(days.get('2026-10-11')?.expenses).toEqual({ EUR: 1000n });
    expect(days.get('2026-10-10')).toEqual({ earnings: { USD: 300n }, expenses: { EUR: 25n } });
  });
});

describe('buildCalendar', () => {
  it('marks today and totals only in-month days', () => {
    const cal = buildCalendar({
      txs: [
        tx({ id: '1', type: 'expense', occurredAt: at('2026-10-10T10:00:00Z') }),
        tx({ id: '2', type: 'earning', amount: 4000n, occurredAt: at('2026-10-31T10:00:00Z') }),
        tx({ id: '3', type: 'expense', amount: 999n, occurredAt: at('2026-09-30T10:00:00Z') }),
      ],
      year: 2026,
      month: 10,
      firstWeekday: 1,
      timeZone: 'UTC',
      now: at('2026-10-25T08:00:00Z'),
    });
    expect(cal.weeks).toHaveLength(6);
    expect(cal.totals).toEqual({
      earnings: { EUR: 4000n },
      expenses: { EUR: 1000n },
      net: { EUR: 3000n },
    });
    const flat = cal.weeks.flat();
    expect(flat.filter((c) => c.isToday).map((c) => c.date)).toEqual(['2026-10-25']);
    expect(flat.find((c) => c.date === '2026-09-30')?.expenses).toEqual({ EUR: 999n });
  });
});

describe('categoryStatistics', () => {
  it('folds sub-categories, includes fees, one currency, excludes adjustments', () => {
    const stats = categoryStatistics({
      txs: [
        tx({ id: '1', type: 'expense', categoryId: 'food' }),
        tx({ id: '2', type: 'expense', categoryId: 'groceries', amount: 3000n }),
        tx({ id: '3', type: 'expense', categoryId: 'food', currency: 'USD' }),
        tx({ id: '4', type: 'transfer', destinationAccountId: 'a2', fee: 40n }),
        tx({ id: '5', type: 'adjustment', amount: 99999n }),
        tx({ id: '6', type: 'earning', amount: 7n, categoryId: null }),
        tx({ id: '7', type: 'expense', occurredAt: at('2026-01-01T00:00:00Z') }),
      ],
      categories: [
        { id: 'food', parentId: null },
        { id: 'groceries', parentId: 'food' },
      ],
      currency: 'EUR',
      from: '2026-10-01',
      to: '2026-10-31',
      timeZone: 'UTC',
    });
    expect(stats.expenses).toEqual([
      { key: 'food', total: 4000n, children: [{ key: 'groceries', total: 3000n }] },
      { key: FEES_KEY, total: 40n, children: [] },
    ]);
    expect(stats.earnings).toEqual([{ key: null, total: 7n, children: [] }]);
  });
});

describe('same-name category merging', () => {
  const range = { currency: 'EUR', from: '2026-10-01', to: '2026-10-31', timeZone: 'UTC' };
  const txs = [
    tx({ id: '1', type: 'expense', categoryId: 'food-a', amount: 100n }),
    tx({ id: '2', type: 'expense', categoryId: 'food-b', amount: 200n }),
    tx({ id: '3', type: 'expense', categoryId: 'groc-a', amount: 10n }),
    tx({ id: '4', type: 'expense', categoryId: 'groc-b', amount: 20n }),
    tx({ id: '5', type: 'expense', categoryId: 'misc-a', amount: 1n }),
    tx({ id: '6', type: 'expense', categoryId: 'misc-b', amount: 2n }),
    tx({ id: '7', type: 'earning', categoryId: 'food-e', amount: 5n }),
    tx({ id: '8', type: 'expense', categoryId: 'fees-user', amount: 4n }),
  ];
  const categories = [
    { id: 'food-a', parentId: null, name: 'Food', kind: 'expense' as const },
    { id: 'food-b', parentId: null, name: '  fOOD ', kind: 'expense' as const },
    { id: 'groc-a', parentId: 'food-a', name: 'Groceries', kind: 'expense' as const },
    { id: 'groc-b', parentId: 'food-b', name: 'groceries', kind: 'expense' as const },
    { id: 'misc-a', parentId: null, name: 'Misc', kind: 'expense' as const },
    { id: 'misc-b', parentId: 'food-a', name: 'Misc', kind: 'expense' as const },
    { id: 'food-e', parentId: null, name: 'Food', kind: 'earning' as const },
    { id: 'fees-user', parentId: null, name: 'Fees', kind: 'expense' as const, systemKey: 'fees' },
  ];
  const input = { ...range, txs, categories };

  it('merges top-level and sub-categories by normalized name, within a kind', () => {
    const { expenses, earnings } = categoryStatistics(input);
    expect(expenses).toContainEqual({
      key: 'food-a',
      total: 332n,
      children: [
        { key: 'groc-a', total: 30n },
        { key: 'misc-b', total: 2n },
      ],
    });
    expect(expenses).toContainEqual({ key: 'misc-a', total: 1n, children: [] });
    expect(expenses).toContainEqual({ key: 'fees-user', total: 4n, children: [] });
    expect(earnings).toEqual([{ key: 'food-e', total: 5n, children: [] }]);
  });

  it('drill-down by any id of the group lists every merged transaction', () => {
    const ids = (categoryKey: string, childId?: string) =>
      statisticsTransactionIds({
        ...input,
        kind: 'expense',
        categoryKey,
        ...(childId ? { childId } : {}),
      }).sort();
    expect(ids('food-b')).toEqual(['1', '2', '3', '4', '6']);
    expect(ids('food-a', 'groc-b')).toEqual(['3', '4']);
    expect(ids('misc-a')).toEqual(['5']);
  });
});

describe('statisticsTransactionIds', () => {
  const txs = [
    tx({ id: '1', type: 'expense', categoryId: 'food' }),
    tx({ id: '2', type: 'expense', categoryId: 'groceries', amount: 3000n }),
    tx({ id: '3', type: 'expense', categoryId: 'food', currency: 'USD' }),
    tx({ id: '4', type: 'transfer', destinationAccountId: 'a2', fee: 40n }),
    tx({ id: '5', type: 'adjustment', amount: 99999n }),
    tx({ id: '6', type: 'earning', amount: 7n, categoryId: null }),
    tx({ id: '7', type: 'expense', occurredAt: at('2026-01-01T00:00:00Z') }),
    tx({ id: '8', type: 'expense', categoryId: null, amount: 5n }),
  ];
  const base = {
    txs,
    categories: [
      { id: 'food', parentId: null },
      { id: 'groceries', parentId: 'food' },
    ],
    currency: 'EUR',
    from: '2026-10-01',
    to: '2026-10-31',
    timeZone: 'UTC',
  };
  const ids = (extra: { kind: 'expense' | 'earning'; categoryKey: string | null; childId?: string }) =>
    statisticsTransactionIds({ ...base, ...extra }).sort();

  it('a top-level row includes its sub-categories', () => {
    expect(ids({ kind: 'expense', categoryKey: 'food' })).toEqual(['1', '2']);
  });

  it('a sub-category row lists only itself', () => {
    expect(ids({ kind: 'expense', categoryKey: 'food', childId: 'groceries' })).toEqual(['2']);
  });

  it('groups transfer fees, uncategorized and earnings', () => {
    expect(ids({ kind: 'expense', categoryKey: FEES_KEY })).toEqual(['4']);
    expect(ids({ kind: 'expense', categoryKey: null })).toEqual(['8']);
    expect(ids({ kind: 'earning', categoryKey: null })).toEqual(['6']);
  });

  it('sums of the listed transactions match the category total', () => {
    const stats = categoryStatistics(base);
    const byId = new Map(txs.map((t) => [t.id, t]));
    for (const g of stats.expenses) {
      const listed = ids({ kind: 'expense', categoryKey: g.key });
      const sum = listed.reduce((s, id) => {
        const t = byId.get(id)!;
        return s + (t.type === 'transfer' ? (t.fee ?? 0n) : t.amount);
      }, 0n);
      expect(sum).toBe(g.total);
    }
  });
});
