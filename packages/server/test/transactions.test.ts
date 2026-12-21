import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '../src';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client;
const id = () => randomUUID();

const cash = id();
const savings = id();
let groceries = '';
let salary = '';

const tx = (over: Record<string, unknown>) => ({
  occurredAt: '2026-10-20T10:00:00Z',
  currency: 'EUR',
  ...over,
});

beforeAll(async () => {
  t = await startTestApp(new Date('2026-10-01T00:00:00Z'));
  alice = await t.newUser('alice');
  await alice.put(`/api/v1/accounts/${cash}`, {
    name: 'Cash',
    type: 'Cash',
    defaultCurrency: 'EUR',
    initialBalance: '100000',
  });
  await alice.put(`/api/v1/accounts/${savings}`, {
    name: 'Savings',
    type: 'Savings',
    defaultCurrency: 'EUR',
  });
  const cats = (await alice.get('/api/v1/categories')).body as { id: string; name: string }[];
  groceries = cats.find((c) => c.name === 'Groceries')!.id;
  salary = cats.find((c) => c.name === 'Salary')!.id;
  t.clock.now = new Date('2026-10-25T12:00:00Z');
});
afterAll(() => t.close());

const balanceOf = async (
  accountId: string,
  currency = 'EUR',
  field: 'current' | 'projected' = 'current',
) => {
  const b = (await alice.get('/api/v1/balances')).body;
  const acc = b.accounts.find((a: { accountId: string }) => a.accountId === accountId);
  return acc.balances.find((x: { currency: string }) => x.currency === currency)?.[field];
};

describe('all five transaction types', () => {
  const expense = id();
  const earning = id();
  const transfer = id();
  const conversion = id();
  const adjustment = id();

  it('creates an expense with category and tags', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${expense}`,
      tx({
        type: 'expense',
        accountId: cash,
        amount: '2500',
        categoryId: groceries,
        name: 'Market',
        tags: ['weekly', 'food'],
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      type: 'expense',
      amount: '2500',
      categoryId: groceries,
      tags: ['food', 'weekly'],
    });
  });

  it('creates an earning', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${earning}`,
      tx({
        type: 'earning',
        accountId: savings,
        amount: '5000',
        categoryId: salary,
        occurredAt: '2026-10-21T08:00:00Z',
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ type: 'earning', accountId: savings, categoryId: salary });
  });

  it('creates a transfer with a fee', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${transfer}`,
      tx({
        type: 'transfer',
        accountId: cash,
        destinationAccountId: savings,
        amount: '10000',
        fee: '150',
        occurredAt: '2026-10-21T09:00:00Z',
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      type: 'transfer',
      fee: '150',
      destinationAccountId: savings,
      categoryId: null,
    });
  });

  it('creates a conversion from a rate and returns the derived rate', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${conversion}`,
      tx({
        type: 'conversion',
        accountId: cash,
        amount: '20000',
        destinationCurrency: 'USD',
        rate: '1.0850',
        occurredAt: '2026-10-21T10:00:00Z',
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      destinationAmount: '21700',
      destinationCurrency: 'USD',
      rate: '1.085',
    });
  });

  it('stores the destination amount and derives the rate when both are not given', async () => {
    const other = id();
    const r = await alice.put(
      `/api/v1/transactions/${other}`,
      tx({
        type: 'conversion',
        accountId: savings,
        amount: '10000',
        destinationCurrency: 'USD',
        destinationAmount: '10850',
        occurredAt: '2026-10-22T10:00:00Z',
      }),
    );
    expect(r.body).toMatchObject({ destinationAmount: '10850', rate: '1.085' });
    await alice.delete(`/api/v1/transactions/${other}`);
  });

  it('creates an adjustment from a target balance (signed difference)', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${adjustment}`,
      tx({
        type: 'adjustment',
        accountId: cash,
        targetBalance: '50000',
        occurredAt: '2026-10-24T00:00:00Z',
      }),
    );
    expect(r.status).toBe(200);
    // 100000 - 2500 - 10150 - 20000 = 67350 -> 50000
    expect(r.body).toMatchObject({ type: 'adjustment', amount: '-17350', categoryId: null });
  });

  it('computes balances from transactions', async () => {
    expect(await balanceOf(cash)).toBe('50000');
    expect(await balanceOf(cash, 'USD')).toBe('21700');
    expect(await balanceOf(savings)).toBe('15000');
    const b = (await alice.get('/api/v1/balances')).body;
    expect(b.netWorth).toEqual([
      { currency: 'EUR', current: '65000', projected: '65000' },
      { currency: 'USD', current: '21700', projected: '21700' },
    ]);
  });

  it('keeps adjustments, conversions and transfer principal out of calendar sums', async () => {
    const cal = (await alice.get('/api/v1/calendar?month=2026-10')).body;
    expect(cal.weeks).toHaveLength(6);
    expect(cal.totals).toEqual({
      earnings: [{ currency: 'EUR', amount: '5000' }],
      expenses: [{ currency: 'EUR', amount: '2650' }],
      net: [{ currency: 'EUR', amount: '2350' }],
    });
    const day = cal.weeks.flat().find((d: { date: string }) => d.date === '2026-10-21');
    expect(day).toMatchObject({
      earnings: [{ currency: 'EUR', amount: '5000' }],
      expenses: [{ currency: 'EUR', amount: '150' }],
    });
    expect(cal.weeks.flat().find((d: { isToday: boolean }) => d.isToday).date).toBe('2026-10-25');
  });

  it('lists with cursor pagination, newest first', async () => {
    const first = (await alice.get('/api/v1/transactions?limit=2')).body;
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = (await alice.get(`/api/v1/transactions?limit=2&cursor=${first.nextCursor}`))
      .body;
    const times = [...first.items, ...second.items].map(
      (i: { occurredAt: string }) => i.occurredAt,
    );
    expect(times).toEqual([...times].sort().reverse());
    expect(new Set([...first.items, ...second.items].map((i: { id: string }) => i.id)).size).toBe(
      first.items.length + second.items.length,
    );
    expect((await alice.get('/api/v1/transactions?cursor=garbage')).status).toBe(422);
  });
});

describe('PUT semantics', () => {
  const txId = id();
  const body = (amount: string, extra: Record<string, unknown> = {}) =>
    tx({ type: 'expense', accountId: cash, amount, ...extra });

  it('is idempotent for an identical retry', async () => {
    const a = await alice.put(`/api/v1/transactions/${txId}`, body('100'));
    const b = await alice.put(`/api/v1/transactions/${txId}`, body('100'));
    expect(b.status).toBe(200);
    expect(b.body.updatedAt).toBe(a.body.updatedAt);
  });

  it('rejects a change without or with a stale updatedAt', async () => {
    const current = (await alice.get(`/api/v1/transactions/${txId}`)).body;
    const noToken = await alice.put(`/api/v1/transactions/${txId}`, body('200'));
    expect(noToken.status).toBe(409);
    expect(noToken.body).toMatchObject({ code: 'conflict' });
    const stale = await alice.put(
      `/api/v1/transactions/${txId}`,
      body('200', { updatedAt: '2020-01-01T00:00:00Z' }),
    );
    expect(stale.status).toBe(409);
    t.clock.now = new Date(t.clock.now.getTime() + 60_000);
    const ok = await alice.put(
      `/api/v1/transactions/${txId}`,
      body('200', { updatedAt: current.updatedAt }),
    );
    expect(ok.status).toBe(200);
    expect(ok.body.amount).toBe('200');
    expect(ok.body.updatedAt).not.toBe(current.updatedAt);
  });
});

describe('validation', () => {
  const put = (over: Record<string, unknown>) =>
    alice.put(`/api/v1/transactions/${id()}`, tx({ accountId: cash, amount: '100', ...over }));

  it('rejects malformed bodies with the error shape', async () => {
    const r = await put({ type: 'expense', amount: 'abc' });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'validation_error', message: expect.any(String) });
  });

  it.each([
    [
      'zero transfer',
      () => ({ type: 'transfer', amount: '0', destinationAccountId: randomUUID() }),
      'invalid_amount',
    ],
    ['unknown currency', () => ({ type: 'expense', currency: 'ZZZ' }), 'unknown_currency'],
    [
      'same-currency conversion',
      () => ({ type: 'conversion', destinationCurrency: 'EUR', rate: '1' }),
      'same_currency',
    ],
    [
      'conversion without rate or amount',
      () => ({ type: 'conversion', destinationCurrency: 'USD' }),
      'missing_rate',
    ],
    [
      'transfer to itself',
      () => ({ type: 'transfer', destinationAccountId: cash }),
      'same_account',
    ],
    [
      'earning category on expense',
      () => ({ type: 'expense', categoryId: salary }),
      'category_kind_mismatch',
    ],
    ['unknown category', () => ({ type: 'expense', categoryId: randomUUID() }), 'unknown_category'],
  ])('%s -> 422 %s', async (_name, over, code) => {
    const r = await put(over());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe(code);
  });

  it('accepts a zero amount on expenses and earnings', async () => {
    const zeroExpense = await put({ type: 'expense', amount: '0' });
    expect(zeroExpense.status).toBe(200);
    expect(zeroExpense.body.amount).toBe('0');
    expect((await put({ type: 'earning', amount: '0', categoryId: salary })).status).toBe(200);
  });

  it('rejects an adjustment that changes nothing', async () => {
    const empty = id();
    await alice.put(`/api/v1/accounts/${empty}`, {
      name: 'Empty',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    const r = await alice.put(
      `/api/v1/transactions/${id()}`,
      tx({ type: 'adjustment', accountId: empty, targetBalance: '0' }),
    );
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('zero_adjustment');
  });

  it('refuses to assign the system Fees category', async () => {
    const fees = (await alice.get('/api/v1/categories')).body.find(
      (c: { system: boolean }) => c.system,
    );
    const r = await put({ type: 'expense', categoryId: fees.id });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('system_category');
  });
});

describe('database CHECK constraints guard each type', () => {
  const insert = (values: Record<string, unknown>) =>
    t.rt.deps.db.insert(schema.transactions).values({
      type: 'expense',
      occurredAt: new Date(),
      currency: 'EUR',
      amount: 1n,
      accountId: cash,
      ...values,
    } as typeof schema.transactions.$inferInsert);

  it.each([
    [
      'conversion with the same currency',
      () => ({ type: 'conversion', destinationCurrency: 'EUR', destinationAmount: 1n }),
    ],
    [
      'conversion without destination amount',
      () => ({ type: 'conversion', destinationCurrency: 'USD' }),
    ],
    [
      'transfer with a destination currency',
      () => ({
        type: 'transfer',
        destinationAccountId: savings,
        fee: 0n,
        destinationCurrency: 'USD',
      }),
    ],
    [
      'transfer to its own account',
      () => ({ type: 'transfer', destinationAccountId: cash, fee: 0n }),
    ],
    [
      'transfer with a category',
      () => ({ type: 'transfer', destinationAccountId: savings, fee: 0n, categoryId: groceries }),
    ],
    ['adjustment with a category', () => ({ type: 'adjustment', categoryId: groceries })],
    ['zero adjustment', () => ({ type: 'adjustment', amount: 0n })],
    ['expense with a fee', () => ({ type: 'expense', fee: 1n })],
    ['negative expense', () => ({ type: 'expense', amount: -1n })],
  ])('rejects %s', async (_n, values) => {
    const err = await insert(values()).then(
      () => null,
      (e: Error & { cause?: Error }) => e,
    );
    expect(err, 'insert should be rejected').not.toBeNull();
    expect(err!.cause?.message ?? err!.message).toMatch(/violates check constraint "transactions_/);
  });
});

describe('projected vs current balance', () => {
  it('shows future transactions only in the projected balance', async () => {
    const future = id();
    await alice.put(
      `/api/v1/transactions/${future}`,
      tx({
        type: 'earning',
        accountId: savings,
        amount: '7000',
        occurredAt: '2026-12-01T10:00:00Z',
      }),
    );
    const before = (await alice.get('/api/v1/balances?asOf=2026-11-30')).body;
    const after = (await alice.get('/api/v1/balances?asOf=2026-12-01')).body;
    const eur = (b: any) =>
      b.accounts
        .find((a: any) => a.accountId === savings)
        .balances.find((x: any) => x.currency === 'EUR');
    expect(eur(before)).toMatchObject({ current: '15000', projected: '15000' });
    expect(eur(after)).toMatchObject({ current: '15000', projected: '22000' });
    await alice.delete(`/api/v1/transactions/${future}`);
  });
});

describe('account deletion', () => {
  it('permanently removes its transactions, including transfers, and changes the other balance', async () => {
    const a = id();
    const b = id();
    const out = id();
    const spend = id();
    await alice.put(`/api/v1/accounts/${a}`, { name: 'A', type: 'Cash', defaultCurrency: 'EUR' });
    await alice.put(`/api/v1/accounts/${b}`, { name: 'B', type: 'Cash', defaultCurrency: 'EUR' });
    await alice.put(
      `/api/v1/transactions/${out}`,
      tx({
        type: 'transfer',
        accountId: a,
        destinationAccountId: b,
        amount: '1000',
        fee: '10',
      }),
    );
    await alice.put(
      `/api/v1/transactions/${spend}`,
      tx({ type: 'expense', accountId: b, amount: '300' }),
    );
    expect(await balanceOf(b)).toBe('700');

    expect((await alice.delete(`/api/v1/accounts/${a}`)).status).toBe(204);
    expect((await alice.get(`/api/v1/transactions/${out}`)).status).toBe(404);
    expect((await alice.get(`/api/v1/transactions/${spend}`)).status).toBe(200);
    expect(await balanceOf(b)).toBe('-300');
    expect((await alice.get('/api/v1/accounts')).body.some((x: { id: string }) => x.id === a)).toBe(
      false,
    );
  });
});

describe('categories', () => {
  it('protects the system Fees category and categories in use', async () => {
    const cats = (await alice.get('/api/v1/categories')).body;
    const fees = cats.find((c: { system: boolean }) => c.system);
    expect((await alice.delete(`/api/v1/categories/${fees.id}`)).status).toBe(403);
    expect(
      (await alice.put(`/api/v1/categories/${fees.id}`, { kind: 'expense', name: 'Renamed' }))
        .status,
    ).toBe(403);

    const used = await alice.delete(`/api/v1/categories/${groceries}`);
    expect(used.status).toBe(409);
    expect(used.body.code).toBe('category_in_use');
  });

  it('allows one level of sub-categories and deletes unused ones', async () => {
    const parent = id();
    const child = id();
    const grandchild = id();
    expect(
      (await alice.put(`/api/v1/categories/${parent}`, { kind: 'expense', name: 'Pets' })).status,
    ).toBe(200);
    expect(
      (
        await alice.put(`/api/v1/categories/${child}`, {
          kind: 'expense',
          name: 'Vet',
          parentId: parent,
        })
      ).status,
    ).toBe(200);
    const deep = await alice.put(`/api/v1/categories/${grandchild}`, {
      kind: 'expense',
      name: 'X',
      parentId: child,
    });
    expect(deep.status).toBe(422);
    expect((await alice.delete(`/api/v1/categories/${parent}`)).body.code).toBe(
      'category_has_children',
    );
    expect((await alice.delete(`/api/v1/categories/${child}`)).status).toBe(204);
    expect((await alice.delete(`/api/v1/categories/${parent}`)).status).toBe(204);
  });
});

describe('currencies', () => {
  it('supports custom currencies and locks precision once used', async () => {
    const acc = id();
    expect(
      (await alice.put('/api/v1/currencies/BUONI', { name: 'Buoni pasto', precision: 0 })).body,
    ).toMatchObject({
      code: 'BUONI',
      precision: 0,
      isCustom: true,
    });
    expect(
      (
        await alice.put('/api/v1/currencies/BUONI', {
          name: 'Buoni pasto',
          precision: 2,
          updatedAt: (await alice.get('/api/v1/currencies')).body.find(
            (c: any) => c.code === 'BUONI',
          ).updatedAt,
        })
      ).status,
    ).toBe(200);
    await alice.put(`/api/v1/accounts/${acc}`, {
      name: 'Meal',
      type: 'Benefits',
      defaultCurrency: 'BUONI',
      initialBalance: '5',
    });
    const current = (await alice.get('/api/v1/currencies')).body.find(
      (c: any) => c.code === 'BUONI',
    );
    const locked = await alice.put('/api/v1/currencies/BUONI', {
      name: 'Buoni pasto',
      precision: 0,
      updatedAt: current.updatedAt,
    });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('currency_in_use');
    expect((await alice.delete('/api/v1/currencies/BUONI')).status).toBe(409);
    expect(
      (await alice.put('/api/v1/currencies/bad code', { name: 'x', precision: 2 })).status,
    ).toBeGreaterThanOrEqual(400);
  });
});
