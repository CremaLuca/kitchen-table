import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { notifications, pushSubscriptions } from '../src/db/schema';
import { SubscriptionGoneError, type PushSender } from '../src/push';
import { runRecurringReminders } from '../src/services/notifications';
import { startTestApp, type Client, type TestApp } from './harness';

interface Pushed {
  endpoint: string;
  payload: { title: string; body: string; url: string };
}
const pushed: Pushed[] = [];
const gone = new Set<string>();
const push: PushSender = {
  publicKey: 'test-public-key',
  async send(target, payload) {
    pushed.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
    if (gone.has(target.endpoint)) throw new SubscriptionGoneError('gone');
  },
};

let t: TestApp;
let alice: Client;
let bob: Client;
let group: string;
let groupAccount: string;
let personal: string;

const subscribe = (c: Client, name: string) =>
  c.put('/api/v1/push/subscriptions', {
    endpoint: `https://push.example/${name}`,
    keys: { p256dh: 'p', auth: 'a' },
  });
const inbox = async (c: Client) => (await c.get('/api/v1/notifications')).body as any[];
const expense = (c: Client, accountId: string, amount: string, extra = {}) => {
  const id = randomUUID();
  return c.put(`/api/v1/transactions/${id}`, {
    type: 'expense',
    accountId,
    currency: 'EUR',
    amount,
    occurredAt: '2026-10-20T10:00:00Z',
    ...extra,
  });
};

beforeAll(async () => {
  t = await startTestApp(undefined, {}, { push });
  [alice, bob] = await Promise.all([t.newUser('alice'), t.newUser('bob')]);
  personal = randomUUID();
  await alice.put(`/api/v1/accounts/${personal}`, {
    name: 'Alice wallet',
    type: 'Cash',
    defaultCurrency: 'EUR',
  });
  group = (await alice.post('/api/v1/groups', { name: 'Flat' })).body.id;
  await alice.post(`/api/v1/groups/${group}/members`, { userId: bob.userId, role: 'editor' });
  groupAccount = randomUUID();
  await alice.put(`/api/v1/accounts/${groupAccount}`, {
    ownerType: 'group',
    ownerId: group,
    name: 'Joint',
    type: 'Checking',
    defaultCurrency: 'EUR',
  });
  await subscribe(alice, 'alice');
  await subscribe(bob, 'bob');
});
afterAll(() => t.close());

describe('push configuration', () => {
  it('reports the key to subscribe with', async () => {
    expect((await alice.get('/api/v1/push/config')).body).toEqual({
      enabled: true,
      publicKey: 'test-public-key',
    });
  });

  it('registers a device once per endpoint and moves it to the latest user', async () => {
    await subscribe(alice, 'shared-device');
    await subscribe(bob, 'shared-device');
    const rows = await t.rt.deps.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, 'https://push.example/shared-device'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(bob.userId);
    await bob.delete(
      '/api/v1/push/subscriptions?endpoint=https%3A%2F%2Fpush.example%2Fshared-device',
    );
  });
});

describe('shared account transactions', () => {
  it('notifies the people an account is shared with, not the author', async () => {
    expect((await alice.put(`/api/v1/shares/${bob.userId}`, { accountIds: null })).status).toBe(
      200,
    );
    pushed.length = 0;
    const r = await expense(alice, personal, '1250', { name: 'Lunch' });
    expect(r.status).toBe(200);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({ endpoint: 'https://push.example/bob' });
    expect(pushed[0]!.payload.title).toBe('alice added a transaction');
    expect(pushed[0]!.payload.body).toBe('Expense 12.50 EUR on Alice wallet: Lunch');
    expect(await inbox(alice)).toHaveLength(0);
    expect(await inbox(bob)).toHaveLength(1);
  });

  it('does not notify again for an identical retry or for an edit', async () => {
    pushed.length = 0;
    const id = randomUUID();
    const body = {
      type: 'expense',
      accountId: personal,
      currency: 'EUR',
      amount: '100',
      occurredAt: '2026-10-20T10:00:00Z',
    };
    const first = await alice.put(`/api/v1/transactions/${id}`, body);
    await alice.put(`/api/v1/transactions/${id}`, body);
    expect(pushed).toHaveLength(1);
    await alice.put(`/api/v1/transactions/${id}`, {
      ...body,
      amount: '200',
      updatedAt: first.body.updatedAt,
    });
    expect(pushed).toHaveLength(1);
  });

  it('stops after the share is removed', async () => {
    await alice.delete(`/api/v1/shares/${bob.userId}`);
    pushed.length = 0;
    await expense(alice, personal, '300');
    expect(pushed).toHaveLength(0);
  });

  it('notifies every group member except the author', async () => {
    pushed.length = 0;
    await expense(bob, groupAccount, '100', { name: 'Milk' });
    expect(pushed.map((p) => p.endpoint)).toEqual(['https://push.example/alice']);
    expect(pushed[0]!.payload.title).toBe('bob added a transaction');
  });

  it('delivers in the language of the recipient', async () => {
    await alice.put('/api/v1/settings', { language: 'it' });
    pushed.length = 0;
    await expense(bob, groupAccount, '100');
    expect(pushed[0]!.payload.title).toBe('bob ha aggiunto una transazione');
    expect(pushed[0]!.payload.body).toContain('Spesa');
    await alice.put('/api/v1/settings', { language: 'en' });
  });
});

describe('group budget', () => {
  it('notifies the other members once, when a limit is crossed', async () => {
    const q = `?ownerType=group&ownerId=${group}`;
    const saved = await alice.put(`/api/v1/budget${q}`, {
      periodicity: 'monthly',
      items: [{ categoryId: null, currency: 'EUR', amount: '100000' }],
    });
    expect(saved.status).toBe(200);
    const budgetPushes = () => pushed.filter((p) => p.payload.title.startsWith('Budget exceeded'));

    pushed.length = 0;
    await expense(bob, groupAccount, '60000');
    expect(budgetPushes()).toHaveLength(0);

    await expense(bob, groupAccount, '50000');
    expect(budgetPushes().map((p) => p.endpoint)).toEqual(['https://push.example/alice']);
    expect(budgetPushes()[0]!.payload.title).toBe('Budget exceeded in "Flat"');
    expect(budgetPushes()[0]!.payload.body).toBe('Total: 1102.00 EUR spent of 1000.00 EUR');

    // Already over the limit: a further expense does not repeat the alert.
    await expense(bob, groupAccount, '1000');
    expect(budgetPushes()).toHaveLength(1);
  });
});

describe('group budget edits', () => {
  it('notifies when an edit crosses a limit, not when it stays over', async () => {
    const trip = (await alice.post('/api/v1/groups', { name: 'Trip' })).body.id;
    await alice.post(`/api/v1/groups/${trip}/members`, { userId: bob.userId, role: 'editor' });
    const account = randomUUID();
    await alice.put(`/api/v1/accounts/${account}`, {
      ownerType: 'group',
      ownerId: trip,
      name: 'Trip cash',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    await alice.put(`/api/v1/budget?ownerType=group&ownerId=${trip}`, {
      periodicity: 'monthly',
      items: [{ categoryId: null, currency: 'EUR', amount: '10000' }],
    });
    const budgetPushes = () =>
      pushed.filter((p) => p.payload.title === 'Budget exceeded in "Trip"');

    pushed.length = 0;
    const id = randomUUID();
    const body = {
      type: 'expense',
      accountId: account,
      currency: 'EUR',
      amount: '6000',
      occurredAt: '2026-10-20T10:00:00Z',
    };
    const first = await bob.put(`/api/v1/transactions/${id}`, body);
    expect(budgetPushes()).toHaveLength(0);

    const second = await bob.put(`/api/v1/transactions/${id}`, {
      ...body,
      amount: '15000',
      updatedAt: first.body.updatedAt,
    });
    expect(budgetPushes().map((p) => p.endpoint)).toEqual(['https://push.example/alice']);

    await bob.put(`/api/v1/transactions/${id}`, {
      ...body,
      amount: '16000',
      updatedAt: second.body.updatedAt,
    });
    expect(budgetPushes()).toHaveLength(1);
  });
});

describe('transfers', () => {
  it('notify the viewers of the destination account', async () => {
    pushed.length = 0;
    const r = await alice.put(`/api/v1/transactions/${randomUUID()}`, {
      type: 'transfer',
      accountId: personal,
      destinationAccountId: groupAccount,
      currency: 'EUR',
      amount: '500',
      occurredAt: '2026-10-20T10:00:00Z',
    });
    expect(r.status).toBe(200);
    expect(pushed.map((p) => p.endpoint)).toEqual(['https://push.example/bob']);
  });

  it('lock the currency of the destination owner', async () => {
    const owner = { ownerType: 'group', ownerId: group };
    for (const o of [{}, owner]) {
      await alice.put('/api/v1/currencies/PTS', { name: 'Points', precision: 2, ...o });
    }
    const r = await alice.put(`/api/v1/transactions/${randomUUID()}`, {
      type: 'transfer',
      accountId: personal,
      destinationAccountId: groupAccount,
      currency: 'PTS',
      amount: '500',
      occurredAt: '2026-10-20T10:00:00Z',
    });
    expect(r.status).toBe(200);
    const current = (
      await alice.get(`/api/v1/currencies?ownerType=group&ownerId=${group}`)
    ).body.find((c: any) => c.code === 'PTS');
    const locked = await alice.put('/api/v1/currencies/PTS', {
      name: 'Points',
      precision: 0,
      updatedAt: current.updatedAt,
      ...owner,
    });
    expect(locked.status).toBe(409);
  });
});

describe('group invites', () => {
  it('shows an email-bound invite to an existing user', async () => {
    const carol = await t.admin.post('/api/v1/admin/users', {
      username: 'carol',
      password: 'password-123',
      email: 'carol@example.com',
    });
    expect(carol.status).toBe(201);
    const made = await alice.post(`/api/v1/groups/${group}/invites`, {
      role: 'viewer',
      email: 'carol@example.com',
    });
    expect(made.status).toBe(201);
    const [note] = await t.rt.deps.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, carol.body.id));
    expect(note).toMatchObject({ type: 'group_invite' });
    expect((note!.payload as any).url).toBe(made.body.url);
  });
});

describe('recurring reminders', () => {
  const series = (extra = {}) => {
    const id = randomUUID();
    return {
      id,
      put: () =>
        alice.put(`/api/v1/transactions/${id}`, {
          type: 'expense',
          accountId: personal,
          currency: 'EUR',
          amount: '4500',
          name: 'Rent',
          occurredAt: '2026-10-26T09:00:00Z',
          repeat: { frequency: 'monthly' },
          ...extra,
        }),
    };
  };

  it('reminds the day before, once, and not for skipped occurrences', async () => {
    const rent = series();
    await rent.put();
    const skipped = series();
    await skipped.put();
    await alice.delete(`/api/v1/transactions/${skipped.id}?scope=this`);

    expect(await runRecurringReminders(t.rt.deps)).toBe(1);
    const reminders = (await inbox(alice)).filter((n) => n.type === 'recurring_reminder');
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ title: 'Repeating transaction tomorrow' });
    expect(reminders[0].body).toContain('45.00 EUR');

    expect(await runRecurringReminders(t.rt.deps)).toBe(0);
  });

  it('stays quiet when nothing is due tomorrow', async () => {
    t.clock.now = new Date('2026-10-28T12:00:00Z');
    expect(await runRecurringReminders(t.rt.deps)).toBe(0);
    t.clock.now = new Date('2026-10-25T12:00:00Z');
  });
});

describe('inbox', () => {
  it('lists newest first and marks everything read', async () => {
    const items = await inbox(alice);
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((n) => n.readAt === null)).toBe(true);
    expect((await alice.post('/api/v1/notifications/read')).status).toBe(204);
    expect((await inbox(alice)).every((n) => n.readAt !== null)).toBe(true);
    expect((await inbox(bob)).some((n) => n.readAt === null)).toBe(true);
  });
});

describe('dead subscriptions', () => {
  it('are removed when the push service reports them gone', async () => {
    gone.add('https://push.example/bob');
    await expense(alice, groupAccount, '100');
    await vi.waitFor(async () => {
      const rows = await t.rt.deps.db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, bob.userId!));
      expect(rows).toHaveLength(0);
    });
  });
});

describe('notification preferences', () => {
  it('turning a kind off skips the push but keeps the inbox row', async () => {
    await alice.put('/api/v1/settings', { notifySharedTransaction: false });
    pushed.length = 0;
    const before = (await inbox(alice)).length;
    await expense(bob, groupAccount, '100');
    expect(pushed).toHaveLength(0);
    expect((await inbox(alice)).length).toBe(before + 1);
    await alice.put('/api/v1/settings', { notifySharedTransaction: true });
    await expense(bob, groupAccount, '100');
    expect(pushed.map((p) => p.endpoint)).toEqual(['https://push.example/alice']);
  });
});

describe('test notification', () => {
  it('pushes to every device of the caller without an inbox row', async () => {
    await subscribe(alice, 'alice-phone');
    pushed.length = 0;
    const before = (await inbox(alice)).length;
    const r = await alice.post('/api/v1/push/test');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ sent: 2 });
    expect(pushed.map((p) => p.endpoint).sort()).toEqual([
      'https://push.example/alice',
      'https://push.example/alice-phone',
    ]);
    expect((await inbox(alice)).length).toBe(before);
  });

  it('drops gone devices and fails when none can be reached', async () => {
    gone.add('https://push.example/alice');
    gone.add('https://push.example/alice-phone');
    expect((await alice.post('/api/v1/push/test')).status).toBe(422);
    const rows = await t.rt.deps.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, alice.userId!));
    expect(rows).toHaveLength(0);
  });

  it('fails when the caller has no device', async () => {
    expect((await bob.post('/api/v1/push/test')).status).toBe(422);
  });
});
