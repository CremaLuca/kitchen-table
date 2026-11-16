import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client; // owner
let bob: Client; // recipient
let carol: Client; // stranger

const a1 = randomUUID();
const a2 = randomUUID();
const b1 = randomUUID();
const secretCategory = randomUUID();
let groceries = '';

const account = (c: Client, id: string, name: string, currency = 'EUR') =>
  c.put(`/api/v1/accounts/${id}`, { name, type: 'Cash', defaultCurrency: currency });

const spend = (
  c: Client,
  accountId: string,
  amount: string,
  over: Record<string, unknown> = {},
  currency = 'EUR',
) =>
  c.put(`/api/v1/transactions/${randomUUID()}`, {
    type: 'expense',
    accountId,
    currency,
    amount,
    occurredAt: '2026-10-02T10:00:00Z',
    ...over,
  });

const ids = (r: { body: { id: string }[] }) => r.body.map((x) => x.id).sort();
const expenseTotals = (r: { body: any }) =>
  Object.fromEntries(r.body.totals.expenses.map((a: any) => [a.currency, a.amount]));
const txNames = async (c: Client, query = '') =>
  (await c.get(`/api/v1/transactions${query}`)).body.items.map((x: any) => x.name).sort();

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob, carol] = await Promise.all([
    t.newUser('alice'),
    t.newUser('bob'),
    t.newUser('carol'),
  ]);
  groceries = (await alice.get('/api/v1/categories')).body.find(
    (c: any) => c.name === 'Groceries',
  ).id;
  await alice.put('/api/v1/currencies/ALICECOIN', { name: 'Alice coin', precision: 4 });
  await alice.put(`/api/v1/categories/${secretCategory}`, { kind: 'expense', name: 'Secret' });
  expect((await account(alice, a1, 'Shared one')).status).toBe(200);
  expect((await account(alice, a2, 'Private two', 'ALICECOIN')).status).toBe(200);
  expect((await account(bob, b1, 'Bob own')).status).toBe(200);
  expect(
    (await spend(alice, a1, '500', { categoryId: groceries, name: 'shared lunch' })).status,
  ).toBe(200);
  expect(
    (
      await spend(
        alice,
        a2,
        '70000',
        { categoryId: secretCategory, name: 'hidden lunch' },
        'ALICECOIN',
      )
    ).status,
  ).toBe(200);
  expect((await spend(bob, b1, '100', { name: 'bob lunch' })).status).toBe(200);
});
afterAll(() => t.close());

describe('managing shares', () => {
  it('rejects bad shares', async () => {
    expect((await alice.put(`/api/v1/shares/${alice.userId}`, { accountIds: null })).status).toBe(
      422,
    );
    expect((await alice.put('/api/v1/shares/nobody', { accountIds: null })).status).toBe(404);
    expect((await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [] })).status).toBe(422);
    // Not yours to share.
    expect((await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [b1] })).status).toBe(
      422,
    );
    expect(
      (await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [randomUUID()] })).status,
    ).toBe(422);
    expect((await alice.get('/api/v1/shares')).body).toEqual([]);
  });

  it('lists, replaces and removes outgoing shares', async () => {
    const made = await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [a1] });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ userId: bob.userId, username: 'bob', accountIds: [a1] });
    const again = await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [a1, a2] });
    expect(again.body.accountIds.sort()).toEqual([a1, a2].sort());
    expect((await alice.get('/api/v1/shares')).body).toHaveLength(1);
    expect((await bob.get('/api/v1/shares')).body).toEqual([]);
    expect((await alice.delete(`/api/v1/shares/${bob.userId}`)).status).toBe(204);
    expect((await alice.delete(`/api/v1/shares/${bob.userId}`)).status).toBe(404);
  });
});

describe('a share limited to some accounts', () => {
  beforeAll(async () => {
    await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [a1] });
  });

  it('shows only the shared accounts and their transactions, read-only', async () => {
    expect(ids(await bob.get('/api/v1/accounts'))).toEqual([a1, b1].sort());
    const shared = (await bob.get('/api/v1/accounts')).body.find((a: any) => a.id === a1);
    expect(shared.capabilities).toEqual({ write: false, manage: false });
    expect(await txNames(bob)).toEqual(['bob lunch', 'shared lunch']);
    expect((await bob.get('/api/v1/search?q=lunch')).body.items).toHaveLength(2);
    expect((await bob.get('/api/v1/search?q=hidden')).body.items).toHaveLength(0);
    expect((await bob.get('/api/v1/owners')).body.map((o: any) => o.relation)).toEqual([
      'self',
      'shared',
    ]);
  });

  it('does not expose the owner whole category and currency lists', async () => {
    const names = (await bob.get('/api/v1/categories')).body
      .filter((c: any) => c.ownerId === alice.userId)
      .map((c: any) => c.name);
    expect(names).toContain('Groceries');
    expect(names).not.toContain('Secret');
    expect(names).not.toContain('Salary');
    const codes = (await bob.get('/api/v1/currencies')).body
      .filter((c: any) => c.ownerId === alice.userId)
      .map((c: any) => c.code);
    expect(codes).toEqual(['EUR']);
  });

  it('keeps reports to the shared accounts', async () => {
    expect(expenseTotals(await bob.get('/api/v1/calendar?month=2026-10'))).toEqual({ EUR: '600' });
    const balances = (await bob.get('/api/v1/balances')).body;
    expect(balances.accounts.map((a: any) => a.accountId).sort()).toEqual([a1, b1].sort());
    expect(balances.netWorth.map((n: any) => n.currency)).toEqual(['EUR']);
    const stats = (await bob.get('/api/v1/statistics?currency=EUR&from=2026-10-01&to=2026-10-31'))
      .body;
    const categoryIds = stats.expenses.flatMap((e: any) => [
      e.categoryId,
      ...e.children.map((c: any) => c.categoryId),
    ]);
    const categoryNames = (await bob.get('/api/v1/categories')).body
      .filter((c: any) => categoryIds.includes(c.id))
      .map((c: any) => c.name);
    // Same-named categories of both owners merge, so the id may be bob's twin of Groceries.
    expect(categoryNames).toContain('Groceries');
    expect(categoryIds).not.toContain(secretCategory);
  });

  it('never grants write access or a look at other accounts', async () => {
    expect((await spend(bob, a1, '1')).status).toBe(403);
    expect((await spend(bob, a2, '1')).status).toBe(404);
    const rename = { name: 'mine now', type: 'Cash', defaultCurrency: 'EUR' };
    expect((await bob.put(`/api/v1/accounts/${a1}`, rename)).status).toBe(403);
    expect((await bob.delete(`/api/v1/accounts/${a1}`)).status).toBe(403);
    const hidden = (await alice.get('/api/v1/transactions')).body.items.find(
      (x: any) => x.name === 'hidden lunch',
    );
    expect((await bob.get(`/api/v1/transactions/${hidden.id}`)).status).toBe(404);
    expect((await carol.get('/api/v1/accounts')).body).toEqual([]);
  });

  it('follows the share when the owner deletes a shared account', async () => {
    const extra = randomUUID();
    await account(alice, extra, 'Temporary');
    await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [a1, extra] });
    await alice.delete(`/api/v1/accounts/${extra}`);
    expect((await alice.get('/api/v1/shares')).body[0].accountIds).toEqual([a1]);
    await alice.delete(`/api/v1/accounts/${a1}`);
    expect((await alice.get('/api/v1/shares')).body).toEqual([]);
    expect(ids(await bob.get('/api/v1/accounts'))).toEqual([b1]);
    // Put the fixture back for later tests.
    await account(alice, a1, 'Shared one');
    await spend(alice, a1, '500', { categoryId: groceries, name: 'shared lunch' });
  });
});

describe('a share of all accounts', () => {
  beforeAll(async () => {
    await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: null });
  });

  it('includes accounts created later and the whole category list', async () => {
    const later = randomUUID();
    await account(alice, later, 'Later');
    expect(ids(await bob.get('/api/v1/accounts'))).toEqual([a1, a2, b1, later].sort());
    const names = (await bob.get('/api/v1/categories')).body
      .filter((c: any) => c.ownerId === alice.userId)
      .map((c: any) => c.name);
    expect(names).toContain('Secret');
    expect(names).toContain('Salary');
  });
});

describe('owner filter', () => {
  const owners = (q: string) => `owners=${encodeURIComponent(q)}`;
  const accountIds = async (query = '') =>
    ids(await bob.get(`/api/v1/accounts${query ? `?${query}` : ''}`)).filter((i) =>
      ([a1, a2, b1] as string[]).includes(i),
    );

  it('is optional, narrows, and empty means yourself only', async () => {
    expect(await accountIds()).toEqual([a1, a2, b1].sort());
    expect(await accountIds(owners(''))).toEqual([b1]);
    expect(await accountIds(owners(`user:${bob.userId}`))).toEqual([b1]);
    expect(await accountIds(owners(`user:${alice.userId}`))).toEqual([a1, a2].sort());
    expect(await accountIds(owners(`user:${alice.userId},user:${bob.userId}`))).toEqual(
      [a1, a2, b1].sort(),
    );
  });

  it('applies to transactions, search, calendar, balances, categories and export', async () => {
    const only = owners('');
    expect(await txNames(bob, `?${only}`)).toEqual(['bob lunch']);
    expect((await bob.get(`/api/v1/search?q=lunch&${only}`)).body.items).toHaveLength(1);
    expect(expenseTotals(await bob.get(`/api/v1/calendar?month=2026-10&${only}`))).toEqual({
      EUR: '100',
    });
    expect(
      (await bob.get(`/api/v1/balances?${only}`)).body.accounts.map((a: any) => a.accountId),
    ).toEqual([b1]);
    expect(
      (await bob.get(`/api/v1/categories?${only}`)).body.every(
        (c: any) => c.ownerId === bob.userId,
      ),
    ).toBe(true);
    const csv = (await bob.get(`/api/v1/transactions/export.csv?${only}`)).body as string;
    expect(csv).toContain('bob lunch');
    expect(csv).not.toContain('shared lunch');
    expect(await txNames(bob, `?${owners(`user:${alice.userId}`)}`)).toEqual([
      'hidden lunch',
      'shared lunch',
    ]);
  });

  it('can only narrow: unreadable owners add nothing', async () => {
    expect(await accountIds(owners(`user:${carol.userId}`))).toEqual([]);
    expect(await accountIds(owners(`user:${carol.userId},user:${bob.userId}`))).toEqual([b1]);
    const theirs = owners(`user:${alice.userId}`);
    expect((await carol.get(`/api/v1/accounts?${theirs}`)).body).toEqual([]);
    expect((await bob.get('/api/v1/accounts?owners=nonsense')).status).toBe(422);
  });
});

describe('revocation', () => {
  it('takes effect on the next request and nothing was copied', async () => {
    expect((await alice.delete(`/api/v1/shares/${bob.userId}`)).status).toBe(204);
    expect(ids(await bob.get('/api/v1/accounts'))).toEqual([b1]);
    expect(await txNames(bob)).toEqual(['bob lunch']);
    expect(expenseTotals(await bob.get('/api/v1/calendar?month=2026-10'))).toEqual({ EUR: '100' });
    expect((await bob.get('/api/v1/owners')).body.map((o: any) => o.relation)).toEqual(['self']);
    expect((await bob.get('/api/v1/search?q=shared')).body.items).toHaveLength(0);
  });
});

describe('same currency code with different precision', () => {
  const x1 = randomUUID();
  const x2 = randomUUID();

  it('keeps the totals apart and says which precision each has', async () => {
    await alice.put('/api/v1/currencies/XTST', { name: 'Alice test', precision: 2 });
    await bob.put('/api/v1/currencies/XTST', { name: 'Bob test', precision: 4 });
    await account(alice, x1, 'Alice X', 'XTST');
    await account(bob, x2, 'Bob X', 'XTST');
    await spend(alice, x1, '1000', { name: 'x a' }, 'XTST');
    await spend(bob, x2, '10000', { name: 'x b' }, 'XTST');
    await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: [x1] });

    const cal = (await bob.get('/api/v1/calendar?month=2026-10')).body;
    const x = cal.totals.expenses.filter((a: any) => a.currency === 'XTST');
    expect(x.map((a: any) => [a.precision, a.amount]).sort()).toEqual([
      [2, '1000'],
      [4, '10000'],
    ]);
    const eur = cal.totals.expenses.find((a: any) => a.currency === 'EUR');
    expect(eur).not.toHaveProperty('precision');

    const nw = (await bob.get('/api/v1/balances')).body.netWorth.filter(
      (n: any) => n.currency === 'XTST',
    );
    expect(nw.map((n: any) => [n.precision, n.current]).sort()).toEqual([
      [2, '-1000'],
      [4, '-10000'],
    ]);

    const stats = (precision?: number) =>
      bob.get(
        `/api/v1/statistics?currency=XTST&from=2026-10-01&to=2026-10-31${
          precision === undefined ? '' : `&precision=${precision}`
        }`,
      );
    const four = (await stats(4)).body;
    expect(four.precision).toBe(4);
    expect(four.expenses.map((e: any) => e.total)).toEqual(['10000']);
    expect((await stats()).body.expenses.map((e: any) => e.total)).toEqual(['1000']);
  });
});
