import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client;
let bob: Client;

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob] = await Promise.all([t.newUser('alice'), t.newUser('bob')]);
});
afterAll(() => t.close());

const account = async (c: Client, name: string) => {
  const id = randomUUID();
  const r = await c.put(`/api/v1/accounts/${id}`, { name, type: 'cash', defaultCurrency: 'EUR' });
  expect(r.status).toBe(200);
  return id;
};

const expense = (accountId: string, over: Record<string, unknown> = {}) => ({
  type: 'expense',
  accountId,
  currency: 'EUR',
  amount: '1000',
  occurredAt: '2026-10-01T10:00:00Z',
  ...over,
});

describe('account usage', () => {
  it('counts transactions on and transfers to the account', async () => {
    const a = await account(alice, 'A');
    const b = await account(alice, 'B');
    expect((await alice.get(`/api/v1/accounts/${a}/usage`)).body).toEqual({ transactionCount: 0 });
    await alice.put(`/api/v1/transactions/${randomUUID()}`, expense(a));
    await alice.put(`/api/v1/transactions/${randomUUID()}`, {
      ...expense(b),
      type: 'transfer',
      destinationAccountId: a,
    });
    expect((await alice.get(`/api/v1/accounts/${a}/usage`)).body).toEqual({ transactionCount: 2 });
    expect((await alice.get(`/api/v1/accounts/${b}/usage`)).body).toEqual({ transactionCount: 1 });
  });

  it('hides accounts of other users', async () => {
    const a = await account(alice, 'Private');
    expect((await bob.get(`/api/v1/accounts/${a}/usage`)).status).toBe(404);
  });
});

describe('category usage', () => {
  const category = async (c: Client, name: string) => {
    const id = randomUUID();
    const r = await c.put(`/api/v1/categories/${id}`, { kind: 'expense', name });
    expect(r.status).toBe(200);
    return id;
  };

  it('counts transactions and repeating series', async () => {
    const acc = await account(alice, 'Cat');
    const free = await category(alice, 'Free');
    const used = await category(alice, 'Used');
    const repeated = await category(alice, 'Repeated');
    expect((await alice.get(`/api/v1/categories/${free}/usage`)).body).toEqual({
      transactionCount: 0,
      seriesCount: 0,
    });
    await alice.put(`/api/v1/transactions/${randomUUID()}`, expense(acc, { categoryId: used }));
    expect((await alice.get(`/api/v1/categories/${used}/usage`)).body).toMatchObject({
      transactionCount: 1,
      seriesCount: 0,
    });
    await alice.put(
      `/api/v1/transactions/${randomUUID()}`,
      expense(acc, { categoryId: repeated, repeat: { frequency: 'weekly' } }),
    );
    const usage = (await alice.get(`/api/v1/categories/${repeated}/usage`)).body;
    expect(usage.seriesCount).toBe(1);
  });

  it('hides categories of other users', async () => {
    const id = await category(alice, 'Mine');
    expect((await bob.get(`/api/v1/categories/${id}/usage`)).status).toBe(404);
  });
});
