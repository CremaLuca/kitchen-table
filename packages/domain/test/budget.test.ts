import { describe, expect, it } from 'vitest';
import {
  barFill,
  barStatus,
  budgetPeriod,
  budgetRows,
  validateBudgetItems,
  type TransactionRecord,
} from '../src';

describe('barStatus (budget 300.00 = 30000, bar = 40000)', () => {
  it.each([
    [0n, 'green'],
    [29_999n, 'green'],
    [30_000n, 'orange'],
    [39_999n, 'orange'],
    [40_000n, 'orange'],
    [40_001n, 'red'],
  ] as const)('spent %s -> %s', (spent, status) => {
    expect(barStatus(spent, 30_000n)).toBe(status);
  });

  it('fill is 75% at budget and 100% at the full bar', () => {
    expect(barFill(30_000n, 30_000n)).toBeCloseTo(0.75);
    expect(barFill(40_000n, 30_000n)).toBeCloseTo(1);
    expect(barFill(90_000n, 30_000n)).toBe(1);
    expect(barFill(0n, 30_000n)).toBe(0);
  });

  it('is exact on boundaries that are not whole numbers', () => {
    // budget 100 -> full bar at 133.33..; 133 is orange, 134 is red
    expect(barStatus(133n, 100n)).toBe('orange');
    expect(barStatus(134n, 100n)).toBe('red');
  });
});

describe('budgetPeriod', () => {
  it('starts on the 1st', () => {
    expect(budgetPeriod('monthly', '2026-02-17')).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
    });
    expect(budgetPeriod('yearly', '2026-10-25')).toEqual({
      start: '2026-01-01',
      end: '2026-12-31',
    });
  });
});

describe('validateBudgetItems', () => {
  const cats = [
    { id: 'food', parentId: null },
    { id: 'groceries', parentId: 'food' },
  ];

  it('accepts sub <= parent', () => {
    expect(
      validateBudgetItems(
        [
          { categoryId: 'food', currency: 'EUR', amount: 300n },
          { categoryId: 'groceries', currency: 'EUR', amount: 300n },
        ],
        cats,
      ),
    ).toEqual([]);
  });

  it('flags children sum > parent, missing parent, duplicates, bad amounts, unknown categories', () => {
    const codes = (items: Parameters<typeof validateBudgetItems>[0]) =>
      validateBudgetItems(items, cats).map((i) => i.code);
    expect(
      codes([
        { categoryId: 'food', currency: 'EUR', amount: 300n },
        { categoryId: 'groceries', currency: 'EUR', amount: 301n },
      ]),
    ).toEqual(['children_exceed_parent']);
    expect(
      validateBudgetItems(
        [
          { categoryId: 'food', currency: 'EUR', amount: 300n },
          { categoryId: 'groceries', currency: 'EUR', amount: 100n },
          { categoryId: 'dining', currency: 'EUR', amount: 201n },
        ],
        [...cats, { id: 'dining', parentId: 'food' }],
      ),
    ).toEqual([{ code: 'children_exceed_parent', categoryId: 'food', currency: 'EUR' }]);
    expect(codes([{ categoryId: 'groceries', currency: 'EUR', amount: 1n }])).toEqual([
      'parent_budget_missing',
    ]);
    expect(
      codes([
        { categoryId: 'food', currency: 'EUR', amount: 300n },
        { categoryId: 'groceries', currency: 'USD', amount: 1n },
      ]),
    ).toEqual(['parent_budget_missing']);
    expect(
      codes([
        { categoryId: null, currency: 'EUR', amount: 1n },
        { categoryId: null, currency: 'EUR', amount: 2n },
      ]),
    ).toEqual(['duplicate_item']);
    expect(codes([{ categoryId: null, currency: 'EUR', amount: 0n }])).toEqual(['invalid_amount']);
    expect(codes([{ categoryId: 'nope', currency: 'EUR', amount: 5n }])).toEqual([
      'unknown_category',
    ]);
  });
});

describe('budgetRows', () => {
  const t = (p: Partial<TransactionRecord> & { id: string }): TransactionRecord => ({
    type: 'expense',
    occurredAt: new Date('2026-10-10T10:00:00Z'),
    currency: 'EUR',
    amount: 1000n,
    accountId: 'a1',
    ...p,
  });
  const base = {
    items: [
      { categoryId: null, currency: 'EUR', amount: 10_000n },
      { categoryId: 'food', currency: 'EUR', amount: 5000n },
      { categoryId: 'groceries', currency: 'EUR', amount: 2000n },
    ],
    categories: [
      { id: 'food', parentId: null },
      { id: 'groceries', parentId: 'food' },
    ],
    periodicity: 'monthly' as const,
    today: '2026-10-25',
    timeZone: 'UTC',
  };

  it('rolls sub-categories up, counts fees, skips future days and other periods/accounts', () => {
    const rows = budgetRows({
      ...base,
      accountIds: new Set(['a1']),
      txs: [
        t({ id: '1', categoryId: 'groceries', amount: 1500n }),
        t({ id: '2', categoryId: 'food', amount: 500n }),
        t({ id: '3', categoryId: null, amount: 100n }),
        t({ id: '4', type: 'transfer', destinationAccountId: 'a2', fee: 30n }),
        t({ id: '5', categoryId: 'food', occurredAt: new Date('2026-10-25T23:59:00Z') }), // today counts
        t({ id: '6', categoryId: 'food', occurredAt: new Date('2026-10-26T00:00:00Z') }), // future
        t({ id: '7', categoryId: 'food', occurredAt: new Date('2026-09-30T23:00:00Z') }), // other period
        t({ id: '8', categoryId: 'food', accountId: 'hidden' }),
        t({ id: '9', type: 'adjustment', amount: -5000n }),
        t({ id: '10', categoryId: 'food', currency: 'USD' }),
      ],
    });
    expect(rows.map((r) => [r.categoryId, r.spent])).toEqual([
      [null, 1500n + 500n + 100n + 30n + 1000n],
      ['food', 1500n + 500n + 1000n],
      ['groceries', 1500n],
    ]);
    expect(rows[2]).toMatchObject({ parentId: 'food', remaining: 500n, status: 'green' });
  });
});
