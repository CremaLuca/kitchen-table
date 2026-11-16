import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let bob: Client;
const id = () => randomUUID();
const eur = id();
const hiddenAcc = id();
const savings = id();
const cat: Record<string, string> = {};
const ids = {
  grocery: id(),
  pizza: id(),
  salary: id(),
  future: id(),
  secret: id(),
  fee: id(),
  conv: id(),
  adj: id(),
};

const put = (path: string, body: unknown) => bob.put(path, body);
const mk = (txId: string, body: Record<string, unknown>) =>
  put(`/api/v1/transactions/${txId}`, { currency: 'EUR', accountId: eur, ...body });

beforeAll(async () => {
  t = await startTestApp(new Date('2026-10-01T00:00:00Z'));
  bob = await t.newUser('bob');
  await put(`/api/v1/accounts/${eur}`, { name: 'Main', type: 'Checking', defaultCurrency: 'EUR' });
  await put(`/api/v1/accounts/${savings}`, {
    name: 'Savings',
    type: 'Savings',
    defaultCurrency: 'EUR',
  });
  await put(`/api/v1/accounts/${hiddenAcc}`, {
    name: 'Hidden',
    type: 'Other',
    defaultCurrency: 'EUR',
    hidden: true,
  });
  for (const c of (await bob.get('/api/v1/categories')).body) cat[c.name] = c.id;
  t.clock.now = new Date('2026-10-25T12:00:00Z');

  await mk(ids.grocery, {
    type: 'expense',
    amount: '15000',
    occurredAt: '2026-10-10T10:00:00Z',
    categoryId: cat['Groceries'],
    name: 'Weekly market',
    tags: ['food'],
  });
  await mk(ids.pizza, {
    type: 'expense',
    amount: '16000',
    occurredAt: '2026-10-12T20:00:00Z',
    categoryId: cat['Restaurants'],
    name: 'Pizza night',
    notes: 'with friends',
  });
  await mk(ids.salary, {
    type: 'earning',
    amount: '7000',
    occurredAt: '2026-10-05T08:00:00Z',
    categoryId: cat['Salary'],
    name: 'October salary',
  });
  await mk(ids.future, {
    type: 'expense',
    amount: '99999',
    occurredAt: '2026-10-26T10:00:00Z',
    categoryId: cat['Groceries'],
  });
  await mk(ids.secret, {
    type: 'expense',
    amount: '50000',
    occurredAt: '2026-10-11T10:00:00Z',
    accountId: hiddenAcc,
    name: 'Secret stash',
  });
  await mk(ids.fee, {
    type: 'transfer',
    amount: '1000',
    fee: '200',
    destinationAccountId: savings,
    occurredAt: '2026-10-13T10:00:00Z',
  });
  await mk(ids.conv, {
    type: 'conversion',
    amount: '5000',
    destinationCurrency: 'USD',
    rate: '1.1',
    occurredAt: '2026-10-14T10:00:00Z',
  });
  await mk(ids.adj, { type: 'adjustment', amount: '300000', occurredAt: '2026-10-02T10:00:00Z' });
});
afterAll(() => t.close());

const searchIds = async (q: string) =>
  ((await bob.get(`/api/v1/search?q=${encodeURIComponent(q)}`)).body.items as { id: string }[]).map(
    (i) => i.id,
  );

describe('budget', () => {
  const budget = (items: unknown[], extra: Record<string, unknown> = {}) =>
    put('/api/v1/budget', { periodicity: 'monthly', items, ...extra });

  it('rejects sub-category amounts above the parent and orphan sub-categories', async () => {
    const over = await budget([
      { categoryId: cat['Food & drinks'], currency: 'EUR', amount: '30000' },
      { categoryId: cat['Groceries'], currency: 'EUR', amount: '30001' },
    ]);
    expect(over.status).toBe(422);
    expect(over.body.code).toBe('budget_children_exceed_parent');
    expect(over.body.details).toMatchObject({
      category: 'Food & drinks',
      limit: '300.00 EUR',
      sum: '300.01 EUR',
    });
    expect(over.body.details.issues[0].code).toBe('children_exceed_parent');
    const orphan = await budget([{ categoryId: cat['Groceries'], currency: 'EUR', amount: '100' }]);
    expect(orphan.status).toBe(422);
    expect(orphan.body.code).toBe('budget_parent_missing');
    expect(orphan.body.details.category).toBe('Food & drinks');
    expect(orphan.body.details.issues[0].code).toBe('parent_budget_missing');
  });

  it('computes bar status; excludes future days, hidden accounts, adjustments', async () => {
    const saved = await budget([
      { categoryId: null, currency: 'EUR', amount: '100000' },
      { categoryId: cat['Food & drinks'], currency: 'EUR', amount: '30000' },
      { categoryId: cat['Groceries'], currency: 'EUR', amount: '20000' },
    ]);
    expect(saved.status).toBe(200);
    const status = (await bob.get('/api/v1/budget/status')).body;
    expect(status).toMatchObject({
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      today: '2026-10-25',
    });
    const row = (categoryId: string | null | undefined) =>
      status.rows.find((r: any) => r.categoryId === categoryId);
    // global: 15000 + 16000 + transfer fee 200
    expect(row(null)).toMatchObject({ spent: '31200', status: 'green' });
    expect(row(cat['Food & drinks'])).toMatchObject({
      spent: '31000',
      remaining: '-1000',
      status: 'orange',
    });
    expect(row(cat['Food & drinks']).fill).toBeCloseTo(0.775);
    expect(row(cat['Groceries'])).toMatchObject({
      spent: '15000',
      status: 'green',
      parentId: cat['Food & drinks'],
    });
  });

  it('can be limited to some accounts and replays idempotently', async () => {
    const current = (await bob.get('/api/v1/budget')).body;
    t.clock.now = new Date(t.clock.now.getTime() + 60_000);
    const body = {
      periodicity: 'monthly',
      items: [{ categoryId: null, currency: 'EUR', amount: '100000' }],
      accountIds: [savings],
    };
    const a = await put('/api/v1/budget', { ...body, updatedAt: current.updatedAt });
    expect(a.status).toBe(200);
    expect((await put('/api/v1/budget', body)).body.updatedAt).toBe(a.body.updatedAt);
    expect((await put('/api/v1/budget', { ...body, periodicity: 'yearly' })).status).toBe(409);
    expect((await bob.get('/api/v1/budget/status')).body.rows[0].spent).toBe('0');
    expect(
      (await put('/api/v1/budget', { ...body, accountIds: [id()], updatedAt: a.body.updatedAt }))
        .status,
    ).toBe(422);
    expect((await bob.delete('/api/v1/budget')).status).toBe(204);
    expect((await bob.get('/api/v1/budget')).status).toBe(404);
  });
});

describe('statistics', () => {
  it('sums by category with sub-categories folded, fees included, adjustments and hidden accounts excluded', async () => {
    const s = (await bob.get('/api/v1/statistics?currency=EUR&from=2026-10-01&to=2026-10-25')).body;
    expect(s.expenses).toEqual([
      {
        categoryId: cat['Food & drinks'],
        total: '31000',
        children: [
          { categoryId: cat['Restaurants'], total: '16000' },
          { categoryId: cat['Groceries'], total: '15000' },
        ],
      },
      { categoryId: cat['Fees'], total: '200', children: [] },
    ]);
    expect(s.earnings).toEqual([{ categoryId: cat['Salary'], total: '7000', children: [] }]);
  });

  it('lists the transactions behind a row, newest first, for a parent, a child, fees and a kind', async () => {
    const q = '/api/v1/statistics/transactions?currency=EUR&from=2026-10-01&to=2026-10-25';
    const idsOf = async (extra: string) =>
      ((await bob.get(`${q}&${extra}`)).body.items as { id: string }[]).map((i) => i.id);
    expect(await idsOf(`kind=expense&categoryId=${cat['Food & drinks']}`)).toEqual([
      ids.pizza,
      ids.grocery,
    ]);
    expect(await idsOf(`kind=expense&categoryId=${cat['Groceries']}`)).toEqual([ids.grocery]);
    expect(await idsOf(`kind=expense&categoryId=${cat['Fees']}`)).toEqual([ids.fee]);
    expect(await idsOf(`kind=earning&categoryId=${cat['Salary']}`)).toEqual([ids.salary]);
    expect(await idsOf('kind=expense')).toEqual([]);
  });

  it('is per currency and defaults to this month up to today', async () => {
    const usd = (await bob.get('/api/v1/statistics?currency=USD')).body;
    expect(usd).toMatchObject({ from: '2026-10-01', to: '2026-10-25', expenses: [], earnings: [] });
  });

  it('merges same-named categories (case/whitespace-insensitive) into one row and list', async () => {
    const food = (await bob.get('/api/v1/categories')).body.find(
      (c: any) => c.id === cat['Food & drinks'],
    );
    const twin = id();
    const twinTx = id();
    const created = await put(`/api/v1/categories/${twin}`, {
      ownerType: food.ownerType,
      ownerId: food.ownerId,
      kind: 'expense',
      name: '  food &   DRINKS ',
      parentId: null,
    });
    expect(created.status).toBe(200);
    await mk(twinTx, {
      type: 'expense',
      amount: '500',
      occurredAt: '2026-10-15T10:00:00Z',
      categoryId: twin,
    });
    const q = '/api/v1/statistics?currency=EUR&from=2026-10-01&to=2026-10-25';
    const rows = (await bob.get(q)).body.expenses.filter((r: any) =>
      [twin, cat['Food & drinks']].includes(r.categoryId),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].total).toBe('31500');
    const listed = await bob.get(
      `/api/v1/statistics/transactions?currency=EUR&from=2026-10-01&to=2026-10-25&kind=expense&categoryId=${rows[0].categoryId}`,
    );
    expect(listed.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
      [ids.pizza, ids.grocery, twinTx].sort(),
    );
  });
});

describe('search', () => {
  it('searches all fields by default', async () => {
    expect(await searchIds('market')).toEqual([ids.grocery]);
    expect(await searchIds('PIZZA')).toEqual([ids.pizza]);
    expect(await searchIds('restaurants')).toEqual([ids.pizza]);
  });

  it('supports every keyword', async () => {
    expect(await searchIds('_note: friends')).toEqual([ids.pizza]);
    expect(await searchIds('_name: salary')).toEqual([ids.salary]);
    expect(await searchIds('_tag: food')).toEqual([ids.grocery]);
    expect(await searchIds('_category: food')).toEqual(
      expect.arrayContaining([ids.grocery, ids.pizza]),
    );
    expect(await searchIds('_type: earning')).toEqual([ids.salary]);
    expect(await searchIds('pizza _type: earning')).toEqual([]);
    expect(await searchIds('pizza _type: expense')).toEqual([ids.pizza]);
    expect(await searchIds('_account: main _type: earning')).toEqual([ids.salary]);
    expect(await searchIds('_currency: usd')).toEqual([ids.conv]);
    expect(await searchIds('_date: 2026-10-12')).toEqual([ids.pizza]);
    expect(await searchIds('_date: 2026-10-10..2026-10-12 _type: expense')).toEqual([
      ids.pizza,
      ids.grocery,
    ]);
  });

  it('filters by owner name', async () => {
    expect(await searchIds('pizza _owner: nobody-here')).toEqual([]);
    expect(await searchIds('pizza _owner: bob')).toEqual([ids.pizza]);
  });

  it('compares amounts in major units across precisions', async () => {
    const hits = await searchIds('_amount: >=150 _type: expense');
    expect(hits).toEqual(expect.arrayContaining([ids.grocery, ids.pizza, ids.future]));
    expect(hits).not.toContain(ids.secret);
    expect(await searchIds('_amount: 70')).toEqual([ids.salary]);
    expect(await searchIds('_amount: 150..155')).toEqual([ids.grocery]);
  });

  it('never matches hidden accounts and treats LIKE wildcards literally', async () => {
    expect(await searchIds('secret')).toEqual([]);
    expect(await searchIds('%')).toEqual([]);
    expect(await searchIds('_')).toEqual([]);
  });

  it('reports invalid queries and paginates', async () => {
    const bad = await bob.get('/api/v1/search?q=_type%3A%20nope');
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({
      code: 'invalid_query',
      details: { errors: [expect.any(String)] },
    });
    const p1 = (await bob.get('/api/v1/search?q=&limit=2')).body;
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
  });
});

describe('CSV export', () => {
  it('is one table: source for expenses/transfers, destination for earnings/transfers, conversion as transfer', async () => {
    await mk(id(), {
      type: 'expense',
      amount: '100',
      name: '=HYPERLINK("http://x")',
      occurredAt: '2026-10-15T10:00:00Z',
    });
    const res = await bob.get('/api/v1/transactions/export.csv');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const lines = (res.body as string).trim().split('\r\n');
    expect(lines[0]).toBe(
      'datetime,type,name,notes,tags,category,subcategory,source_account,destination_account,source_currency,source_amount,destination_currency,destination_amount,fee,owner',
    );
    const find = (s: string) => lines.find((l) => l.includes(s))!;
    expect(find('Weekly market')).toBe(
      '2026-10-10T10:00:00.000Z,expense,Weekly market,,food,Food & drinks,Groceries,Main,,EUR,150.00,,,,bob',
    );
    expect(find('October salary')).toContain(
      ',earning,October salary,,,Salary,,,Main,,,EUR,70.00,',
    );
    expect(lines.find((l) => l.includes(',transfer,') && l.includes('Savings'))).toContain(
      ',Main,Savings,EUR,10.00,EUR,10.00,2.00',
    );
    expect(lines.find((l) => l.includes('USD'))).toContain(
      ',transfer,,,,,,Main,Main,EUR,50.00,USD,55.00,',
    );
    expect(find('HYPERLINK')).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines.find((l) => l.includes(',adjustment,'))).toBe(
      '2026-10-02T10:00:00.000Z,adjustment,,,,,,Main,,EUR,3000.00,,,,bob',
    );
  });
});

describe('settings', () => {
  it('buckets days in the user timezone and honors the first weekday', async () => {
    const late = id();
    await mk(late, { type: 'expense', amount: '1', occurredAt: '2026-11-30T23:30:00Z' });
    const day = async (date: string) => {
      const cal = (await bob.get('/api/v1/calendar?month=2026-12')).body;
      return cal.weeks.flat().find((d: any) => d.date === date);
    };
    expect((await day('2026-11-30')).expenses).toEqual([{ currency: 'EUR', amount: '1' }]);
    expect((await day('2026-12-01')).expenses).toEqual([]);
    const r = await put('/api/v1/settings', { timezone: 'Europe/Rome', firstWeekday: 0 });
    expect(r.body).toMatchObject({ timezone: 'Europe/Rome', firstWeekday: 0 });
    const cal = (await bob.get('/api/v1/calendar?month=2026-12')).body;
    expect(cal.weeks[0][0].date).toBe('2026-11-29');
    expect((await day('2026-12-01')).expenses).toEqual([{ currency: 'EUR', amount: '1' }]);
    expect((await day('2026-11-30')).expenses).toEqual([]);
    expect((await put('/api/v1/settings', { timezone: 'Mars/Base' })).status).toBe(422);
    await put('/api/v1/settings', { timezone: 'UTC', firstWeekday: 1 });
    await bob.delete(`/api/v1/transactions/${late}`);
  });
});
