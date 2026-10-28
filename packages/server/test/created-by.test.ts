import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client; // group administrator
let bob: Client; // editor
let account: string;

const expense = (accountId: string, over: Record<string, unknown> = {}) => ({
  type: 'expense',
  accountId,
  currency: 'EUR',
  amount: '1000',
  occurredAt: '2026-10-01T10:00:00Z',
  ...over,
});

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob] = await Promise.all([t.newUser('alice'), t.newUser('bob')]);
  const group = (await alice.post('/api/v1/groups', { name: 'Flat' })).body.id as string;
  await alice.post(`/api/v1/groups/${group}/members`, { userId: bob.userId, role: 'editor' });
  account = randomUUID();
  await alice.put(`/api/v1/accounts/${account}`, {
    ownerType: 'group',
    ownerId: group,
    name: 'Shared',
    type: 'Cash',
    defaultCurrency: 'EUR',
  });
});
afterAll(() => t.close());

describe('transaction creator', () => {
  const single = randomUUID();
  const series = randomUUID();
  let updatedAt = '';

  it('is the user who created the transaction', async () => {
    const r = await bob.put(`/api/v1/transactions/${single}`, expense(account));
    expect(r.status).toBe(200);
    expect(r.body.createdBy).toEqual({ id: bob.userId, username: 'bob' });
    updatedAt = r.body.updatedAt;
  });

  it('stays with the creator when someone else edits it', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${single}`,
      expense(account, { amount: '2000', updatedAt }),
    );
    expect(r.status).toBe(200);
    expect(r.body.createdBy).toEqual({ id: bob.userId, username: 'bob' });
  });

  it('is inherited by generated occurrences', async () => {
    const r = await bob.put(
      `/api/v1/transactions/${series}`,
      expense(account, { occurredAt: '2026-10-05T10:00:00Z', repeat: { frequency: 'weekly' } }),
    );
    expect(r.status).toBe(200);
    const items = (await alice.get('/api/v1/transactions?from=2026-10-01&to=2026-11-30&limit=200'))
      .body.items as { repetitionId: string | null; createdBy: { username: string } | null }[];
    const occurrences = items.filter((x) => x.repetitionId === r.body.repetitionId);
    expect(occurrences.length).toBeGreaterThan(3);
    expect(occurrences.every((x) => x.createdBy?.username === 'bob')).toBe(true);
  });

  it('becomes null after the user is deleted', async () => {
    expect((await t.admin.delete(`/api/v1/admin/users/${bob.userId}`)).status).toBe(204);
    const r = await alice.get(`/api/v1/transactions/${single}`);
    expect(r.status).toBe(200);
    expect(r.body.createdBy).toBeNull();
    const s = await alice.get(`/api/v1/transactions/${series}`);
    expect(s.body.createdBy).toBeNull();
  });
});
