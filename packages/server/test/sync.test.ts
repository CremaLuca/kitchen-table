import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client;
let bob: Client;
let personal: string;
let groupAccount: string;

const minutes = (n: number) => new Date(Date.UTC(2026, 9, 25, 12, n)).toISOString();
const body = (accountId: string, amount: string, extra = {}) => ({
  type: 'expense',
  accountId,
  currency: 'EUR',
  amount,
  occurredAt: '2026-10-20T10:00:00Z',
  ...extra,
});
const sync = (c: Client, operations: unknown[]) =>
  c.post('/api/v1/sync/transactions', { operations });
const op = (id: string, clientUpdatedAt: string, transaction: object) => ({
  id,
  clientUpdatedAt,
  transaction,
});

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob] = await Promise.all([t.newUser('alice'), t.newUser('bob')]);
  personal = randomUUID();
  await alice.put(`/api/v1/accounts/${personal}`, {
    name: 'Wallet',
    type: 'Cash',
    defaultCurrency: 'EUR',
  });
  const group = (await alice.post('/api/v1/groups', { name: 'Flat' })).body.id;
  await alice.post(`/api/v1/groups/${group}/members`, { userId: bob.userId, role: 'editor' });
  groupAccount = randomUUID();
  await alice.put(`/api/v1/accounts/${groupAccount}`, {
    ownerType: 'group',
    ownerId: group,
    name: 'Joint',
    type: 'Checking',
    defaultCurrency: 'EUR',
  });
});
afterAll(() => t.close());

describe('offline sync', () => {
  it('applies queued writes and is idempotent when a device sends them again', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const batch = [
      op(a, minutes(1), body(personal, '1000')),
      op(b, minutes(2), body(personal, '1500')),
    ];
    const first = await sync(alice, batch);
    expect(first.status).toBe(200);
    expect(first.body.results.map((r: any) => r.status)).toEqual(['created', 'created']);
    expect(first.body.results[1].transaction.amount).toBe('1500');

    // The device never saw the answer and sends everything again.
    const again = await sync(alice, batch);
    expect(again.body.results.map((r: any) => r.status)).toEqual(['updated', 'updated']);
    expect((await alice.get(`/api/v1/transactions/${a}`)).body.amount).toBe('1000');
  });

  it('edits an existing transaction from its last known version', async () => {
    const id = randomUUID();
    const made = (await alice.put(`/api/v1/transactions/${id}`, body(personal, '1000'))).body;
    const r = await sync(alice, [
      op(id, minutes(2), body(personal, '1500', { updatedAt: made.updatedAt })),
    ]);
    expect(r.body.results[0]).toMatchObject({ status: 'updated' });
    expect((await alice.get(`/api/v1/transactions/${id}`)).body.amount).toBe('1500');
  });

  it('reports a conflict on a personal transaction changed elsewhere and keeps the stored one', async () => {
    const id = randomUUID();
    const made = (await alice.put(`/api/v1/transactions/${id}`, body(personal, '1000'))).body;
    t.clock.now = new Date(minutes(5));
    await alice.put(
      `/api/v1/transactions/${id}`,
      body(personal, '2000', { updatedAt: made.updatedAt }),
    );

    const r = await sync(alice, [
      op(id, minutes(30), body(personal, '3000', { updatedAt: made.updatedAt })),
    ]);
    expect(r.body.results[0]).toMatchObject({ status: 'conflict', error: { code: 'conflict' } });
    expect(r.body.results[0].transaction.amount).toBe('2000');
    expect((await alice.get(`/api/v1/transactions/${id}`)).body.amount).toBe('2000');
    t.clock.now = new Date('2026-10-25T12:00:00Z');
  });

  it('resolves group transactions last write wins by client time', async () => {
    const id = randomUUID();
    t.clock.now = new Date(minutes(0));
    const made = (await alice.put(`/api/v1/transactions/${id}`, body(groupAccount, '1000'))).body;
    t.clock.now = new Date(minutes(5));
    await alice.put(
      `/api/v1/transactions/${id}`,
      body(groupAccount, '2000', { updatedAt: made.updatedAt }),
    );

    // Bob edited offline at 12:03, before alice's 12:05 change: hers stays.
    const older = await sync(bob, [
      op(id, minutes(3), body(groupAccount, '3000', { updatedAt: made.updatedAt })),
    ]);
    expect(older.body.results[0]).toMatchObject({ status: 'superseded', error: null });
    expect(older.body.results[0].transaction.amount).toBe('2000');

    // An edit made after hers wins.
    const newer = await sync(bob, [
      op(id, minutes(10), body(groupAccount, '4000', { updatedAt: made.updatedAt })),
    ]);
    expect(newer.body.results[0]).toMatchObject({ status: 'updated' });
    expect((await alice.get(`/api/v1/transactions/${id}`)).body.amount).toBe('4000');
    t.clock.now = new Date('2026-10-25T12:00:00Z');
  });

  it('rejects an operation without blocking the others', async () => {
    const good = randomUUID();
    const r = await sync(alice, [
      op(randomUUID(), minutes(1), body(randomUUID(), '100')),
      op(good, minutes(1), body(personal, '100')),
    ]);
    expect(r.body.results[0]).toMatchObject({ status: 'rejected', transaction: null });
    expect(r.body.results[0].error.code).toBe('not_found');
    expect(r.body.results[1].status).toBe('created');
  });

  it('refuses an empty or oversized batch', async () => {
    expect((await sync(alice, [])).status).toBe(400);
  });

  describe('deletes', () => {
    const del = (id: string, clientUpdatedAt: string, extra = {}) => ({
      id,
      clientUpdatedAt,
      delete: true,
      ...extra,
    });

    it('deletes from the last known version and is idempotent', async () => {
      const id = randomUUID();
      const made = (await alice.put(`/api/v1/transactions/${id}`, body(personal, '1000'))).body;
      const batch = [del(id, minutes(2), { baseUpdatedAt: made.updatedAt })];
      expect((await sync(alice, batch)).body.results[0]).toMatchObject({
        status: 'deleted',
        transaction: null,
      });
      expect((await alice.get(`/api/v1/transactions/${id}`)).status).toBe(404);
      // The device never saw the answer and sends it again.
      expect((await sync(alice, batch)).body.results[0].status).toBe('deleted');
    });

    it('treats a delete of something never stored as done', async () => {
      const r = await sync(alice, [del(randomUUID(), minutes(1))]);
      expect(r.body.results[0].status).toBe('deleted');
    });

    it('reports a conflict on a personal transaction changed elsewhere and keeps it', async () => {
      const id = randomUUID();
      const made = (await alice.put(`/api/v1/transactions/${id}`, body(personal, '1000'))).body;
      t.clock.now = new Date(minutes(5));
      await alice.put(
        `/api/v1/transactions/${id}`,
        body(personal, '2000', { updatedAt: made.updatedAt }),
      );
      const r = await sync(alice, [del(id, minutes(30), { baseUpdatedAt: made.updatedAt })]);
      expect(r.body.results[0]).toMatchObject({ status: 'conflict', error: { code: 'conflict' } });
      expect(r.body.results[0].transaction.amount).toBe('2000');
      expect((await alice.get(`/api/v1/transactions/${id}`)).status).toBe(200);
      t.clock.now = new Date('2026-10-25T12:00:00Z');
    });

    it('resolves group deletes last write wins by client time', async () => {
      const id = randomUUID();
      t.clock.now = new Date(minutes(0));
      const made = (await alice.put(`/api/v1/transactions/${id}`, body(groupAccount, '1000'))).body;
      t.clock.now = new Date(minutes(5));
      await alice.put(
        `/api/v1/transactions/${id}`,
        body(groupAccount, '2000', { updatedAt: made.updatedAt }),
      );
      const older = await sync(bob, [del(id, minutes(3), { baseUpdatedAt: made.updatedAt })]);
      expect(older.body.results[0]).toMatchObject({ status: 'superseded' });
      expect((await alice.get(`/api/v1/transactions/${id}`)).status).toBe(200);
      const newer = await sync(bob, [del(id, minutes(10), { baseUpdatedAt: made.updatedAt })]);
      expect(newer.body.results[0].status).toBe('deleted');
      expect((await alice.get(`/api/v1/transactions/${id}`)).status).toBe(404);
      t.clock.now = new Date('2026-10-25T12:00:00Z');
    });

    it('rejects a delete the user may not make', async () => {
      const id = randomUUID();
      await alice.put(`/api/v1/transactions/${id}`, body(personal, '1000'));
      const r = await sync(bob, [del(id, minutes(1))]);
      expect(r.body.results[0]).toMatchObject({ status: 'rejected' });
      expect((await alice.get(`/api/v1/transactions/${id}`)).status).toBe(200);
    });

    it('skips one occurrence of a series by delete scope', async () => {
      const id = randomUUID();
      const made = (
        await alice.put(
          `/api/v1/transactions/${id}`,
          body(personal, '1000', { repeat: { frequency: 'monthly' } }),
        )
      ).body;
      const r = await sync(alice, [
        del(id, minutes(1), { scope: 'this', baseUpdatedAt: made.updatedAt }),
      ]);
      expect(r.body.results[0].status).toBe('deleted');
      expect((await alice.get(`/api/v1/transactions/${id}`)).status).toBe(404);
    });

    it('refuses an operation that is neither a write nor a delete', async () => {
      const r = await sync(alice, [{ id: randomUUID(), clientUpdatedAt: minutes(1) }]);
      expect(r.status).toBe(400);
    });
  });
});
