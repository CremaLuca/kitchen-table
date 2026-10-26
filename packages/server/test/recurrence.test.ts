import { randomUUID } from 'node:crypto';
import { count } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '../src';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client;
const id = () => randomUUID();

const cash = id();
let groceries = '';

interface Tx {
  id: string;
  amount: string;
  occurrenceDate: string | null;
  repetitionId: string | null;
  detached: boolean;
  name: string | null;
  occurredAt: string;
  updatedAt: string;
  repeat: { frequency: string; interval: number; endDate: string | null } | null;
}

const expense = (over: Record<string, unknown> = {}) => ({
  type: 'expense',
  accountId: cash,
  currency: 'EUR',
  amount: '1000',
  occurredAt: '2026-01-31T10:00:00Z',
  ...over,
});

const list = async (from: string, to: string) =>
  ((await alice.get(`/api/v1/transactions?from=${from}&to=${to}&limit=200`)).body.items as Tx[])
    .filter((x) => x.repetitionId !== null || x.occurrenceDate !== null)
    .sort((a, b) => (a.occurrenceDate ?? '').localeCompare(b.occurrenceDate ?? ''));

const dates = (items: Tx[]) => items.map((x) => x.occurrenceDate);

beforeAll(async () => {
  t = await startTestApp(new Date('2026-10-25T12:00:00Z'));
  alice = await t.newUser('alice');
  await alice.put(`/api/v1/accounts/${cash}`, {
    name: 'Cash',
    type: 'Cash',
    defaultCurrency: 'EUR',
  });
  const cats = (await alice.get('/api/v1/categories')).body as { id: string; name: string }[];
  groceries = cats.find((c) => c.name === 'Groceries')!.id;
});
afterAll(() => t.close());

describe('series creation and generation', () => {
  const first = id();

  it('creates the first occurrence and generates the rest lazily with month-end clamping', async () => {
    const r = await alice.put(
      `/api/v1/transactions/${first}`,
      expense({ repeat: { frequency: 'monthly' }, categoryId: groceries, tags: ['rent'] }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      occurrenceDate: '2026-01-31',
      detached: false,
      repeat: { frequency: 'monthly', interval: 1, endDate: null },
    });
    const items = await list('2026-01-01', '2026-05-31');
    expect(dates(items)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ]);
    expect(items.every((x) => x.repetitionId === r.body.repetitionId)).toBe(true);
    const generated = (await alice.get(`/api/v1/transactions/${items[1]!.id}`)).body;
    expect(generated).toMatchObject({ categoryId: groceries, tags: ['rent'], amount: '1000' });
    expect(generated.occurredAt).toBe('2026-02-28T10:00:00.000Z');
  });

  it('does not duplicate occurrences under concurrent reads', async () => {
    await alice.put(
      `/api/v1/transactions/${id()}`,
      expense({
        occurredAt: '2026-02-01T09:00:00Z',
        repeat: { frequency: 'daily', endDate: '2026-02-20' },
      }),
    );
    await Promise.all(Array.from({ length: 6 }, () => list('2026-02-01', '2026-03-31')));
    const rows = (await alice.get('/api/v1/transactions?from=2026-02-01&to=2026-02-28&limit=200'))
      .body.items as Tx[];
    const daily = rows.filter((x) => x.repeat?.frequency === 'daily');
    expect(daily).toHaveLength(20);
    expect(new Set(daily.map((x) => x.occurrenceDate)).size).toBe(20);
  });

  it('honors the end date', async () => {
    const items = (await list('2026-02-01', '2026-12-31')).filter(
      (x) => x.repeat?.frequency === 'daily',
    );
    expect(items.at(-1)!.occurrenceDate).toBe('2026-02-20');
  });

  it('projects balances to the requested date and stays capped for unbounded reads', async () => {
    const acc = id();
    await alice.put(`/api/v1/accounts/${acc}`, {
      name: 'Proj',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    await alice.put(
      `/api/v1/transactions/${id()}`,
      expense({
        accountId: acc,
        occurredAt: '2026-10-30T10:00:00Z',
        repeat: { frequency: 'weekly' },
      }),
    );
    const bal = async (asOf: string) => {
      const b = (await alice.get(`/api/v1/balances?asOf=${asOf}`)).body;
      return b.accounts
        .find((a: { accountId: string }) => a.accountId === acc)
        .balances.find((x: { currency: string }) => x.currency === 'EUR');
    };
    expect(await bal('2026-11-13')).toMatchObject({ current: '0', projected: '-3000' });
    expect((await bal('2026-11-06')).projected).toBe('-2000');
    const all = (await alice.get(`/api/v1/transactions?accountId=${acc}&limit=200`)).body
      .items as Tx[];
    // Unbounded list stops one year past today (2027-10-25), plus what earlier reads generated.
    expect(all.some((x) => (x.occurrenceDate ?? '') > '2027-10-31')).toBe(false);
  });

  it('rejects repeating adjustments and an end date before the start', async () => {
    const adj = await alice.put(
      `/api/v1/transactions/${id()}`,
      expense({ type: 'adjustment', amount: '500', repeat: { frequency: 'daily' } }),
    );
    expect(adj.status).toBe(422);
    const bad = await alice.put(
      `/api/v1/transactions/${id()}`,
      expense({ repeat: { frequency: 'daily', endDate: '2026-01-01' } }),
    );
    expect(bad.status).toBe(422);
  });
});

describe('editing and deleting with scopes', () => {
  const first = id();
  let items: Tx[];

  beforeAll(async () => {
    await alice.put(
      `/api/v1/transactions/${first}`,
      expense({
        occurredAt: '2025-03-10T08:00:00Z',
        repeat: { frequency: 'monthly' },
        name: 'Gym',
      }),
    );
    items = await list('2025-03-01', '2025-09-30');
  });

  const reload = async (txId: string) =>
    (await alice.get(`/api/v1/transactions/${txId}`)).body as Tx;
  const put = (tx: Tx, over: Record<string, unknown>, scope: string) => {
    t.clock.now = new Date(t.clock.now.getTime() + 60_000);
    return alice.put(`/api/v1/transactions/${tx.id}?scope=${scope}`, {
      ...expense({ occurredAt: `${tx.occurrenceDate}T08:00:00Z`, name: 'Gym', ...over }),
      updatedAt: tx.updatedAt,
    });
  };

  it('scope this detaches only that occurrence', async () => {
    const r = await put(items[1]!, { amount: '2222' }, 'this');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ amount: '2222', detached: true });
    expect((await reload(items[0]!.id)).amount).toBe('1000');
    expect((await reload(items[2]!.id)).amount).toBe('1000');
  });

  it('scope all updates everything except detached occurrences', async () => {
    const r = await put(await reload(items[0]!.id), { amount: '3000' }, 'all');
    expect(r.status).toBe(200);
    expect((await reload(items[1]!.id)).amount).toBe('2222');
    expect((await reload(items[3]!.id)).amount).toBe('3000');
    expect((await reload(items[5]!.id)).amount).toBe('3000');
  });

  it('scope all moves the time of day of every non-detached occurrence', async () => {
    const r = await put(
      await reload(items[0]!.id),
      { amount: '3000', occurredAt: '2025-03-10T18:30:00Z' },
      'all',
    );
    expect(r.status).toBe(200);
    expect((await reload(items[3]!.id)).occurredAt).toBe('2025-06-10T18:30:00.000Z');
    expect((await reload(items[1]!.id)).occurredAt).toBe('2025-04-10T08:00:00.000Z');
  });

  it('scope future splits the series and leaves the past alone', async () => {
    const target = await reload(items[3]!.id);
    const r = await put(target, { amount: '4000' }, 'future');
    expect(r.status).toBe(200);
    const after = await list('2025-03-01', '2025-09-30');
    expect(dates(after)).toEqual(dates(items));
    expect(after.map((x) => x.amount)).toEqual([
      '3000',
      '2222',
      '3000',
      '4000',
      '4000',
      '4000',
      '4000',
    ]);
    expect(after[2]!.repetitionId).not.toBe(after[3]!.repetitionId);
    expect(after[3]!.repetitionId).toBe(after[6]!.repetitionId);
    const oldRule = (await reload(items[0]!.id)).repeat;
    expect(oldRule?.endDate).toBe('2025-06-09');
    expect(after[4]!.detached).toBe(false);
  });

  it('a stale updatedAt is a conflict', async () => {
    const stale = items[4]!;
    const r = await put(stale, { amount: '1' }, 'this');
    expect(r.status).toBe(409);
  });

  it('delete this skips one occurrence for good', async () => {
    const victim = (await list('2025-03-01', '2025-09-30'))[4]!;
    expect((await alice.delete(`/api/v1/transactions/${victim.id}`)).status).toBe(204);
    expect((await alice.get(`/api/v1/transactions/${victim.id}`)).status).toBe(404);
    expect((await alice.delete(`/api/v1/transactions/${victim.id}`)).status).toBe(404);
    const after = await list('2025-03-01', '2025-12-31');
    expect(dates(after)).not.toContain(victim.occurrenceDate);
    expect(dates(after)).toContain('2025-12-10');
    // Reading again must not resurrect it.
    expect(dates(await list('2025-03-01', '2025-12-31'))).not.toContain(victim.occurrenceDate);
  });

  it('delete future ends the series but keeps detached occurrences', async () => {
    const before = await list('2025-03-01', '2025-12-31');
    const from = before.find((x) => x.occurrenceDate === '2025-09-10')!;
    await put(from, { amount: '777' }, 'this');
    const second = before.find((x) => x.occurrenceDate === '2025-06-10')!;
    expect((await alice.delete(`/api/v1/transactions/${second.id}?scope=future`)).status).toBe(204);
    const after = (await list('2025-03-01', '2026-12-31')).filter((x) => x.name === 'Gym');
    expect(dates(after).filter((d) => d! >= '2025-06-10')).toEqual([]);
    const survivor = (await alice.get(`/api/v1/transactions/${from.id}`)).body as Tx;
    expect(survivor).toMatchObject({ amount: '777', repetitionId: null, occurrenceDate: null });
  });

  it('delete all removes the series', async () => {
    const id1 = id();
    await alice.put(
      `/api/v1/transactions/${id1}`,
      expense({ occurredAt: '2024-01-05T08:00:00Z', repeat: { frequency: 'weekly' } }),
    );
    const some = (await list('2024-01-01', '2024-02-29')).filter(
      (x) => x.repeat?.frequency === 'weekly',
    );
    expect(some.length).toBeGreaterThan(4);
    expect((await alice.delete(`/api/v1/transactions/${id1}?scope=all`)).status).toBe(204);
    expect(
      (await list('2024-01-01', '2024-02-29')).filter((x) => x.repeat?.frequency === 'weekly'),
    ).toHaveLength(0);
  });
});

describe('lifecycle', () => {
  it('a category used only by a series cannot be deleted', async () => {
    const cat = id();
    await alice.put(`/api/v1/categories/${cat}`, { kind: 'expense', name: 'Subscriptions' });
    const txId = id();
    await alice.put(
      `/api/v1/transactions/${txId}`,
      expense({
        occurredAt: '2026-10-01T08:00:00Z',
        categoryId: cat,
        repeat: { frequency: 'yearly' },
      }),
    );
    expect((await alice.delete(`/api/v1/categories/${cat}`)).status).toBe(409);
  });

  it('deleting an account deletes its series', async () => {
    const acc = id();
    await alice.put(`/api/v1/accounts/${acc}`, {
      name: 'Temp',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    await alice.put(
      `/api/v1/transactions/${id()}`,
      expense({ accountId: acc, repeat: { frequency: 'weekly' } }),
    );
    const before = (await t.rt.deps.db.select({ n: count() }).from(schema.repetitions))[0]!.n;
    expect((await alice.delete(`/api/v1/accounts/${acc}`)).status).toBe(204);
    const after = (await t.rt.deps.db.select({ n: count() }).from(schema.repetitions))[0]!.n;
    expect(after).toBe(before - 1);
  });
});
