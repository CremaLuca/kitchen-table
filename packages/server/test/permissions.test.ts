import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../src';
import { can, visibleOwners, type Actor } from '../src/authz';
import { account } from '../src/db/auth-schema';
import { notifications, pushSubscriptions } from '../src/db/schema';
import { startTestApp, type Client, type Reply, type TestApp } from './harness';

type Spec = { paths: Record<string, Record<string, { security?: unknown[] }>> };
const spec = buildOpenApiDocument() as Spec;
const operations = Object.entries(spec.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, op]) => ({
    key: `${method.toUpperCase()} ${path}`,
    method: method.toUpperCase(),
    path,
    secured: Boolean(op.security?.length),
  })),
);

const PUBLIC = new Set([
  'GET /api/v1/health',
  'GET /api/v1/invites/{token}',
  'POST /api/v1/invites/{token}/accept',
  'POST /api/v1/auth/login',
  'GET /api/v1/auth/providers',
  'GET /api/v1/password-resets/{token}',
  'POST /api/v1/password-resets/{token}',
]);

let t: TestApp;
let alice: Client;
let bob: Client;
const fx = {
  account: randomUUID(),
  account2: randomUUID(),
  tx: randomUUID(),
  category: randomUUID(),
  groceries: '',
  apiKeyId: '',
  group: '',
  inviteId: '',
  inviteToken: '',
};

beforeAll(async () => {
  t = await startTestApp(new Date('2026-10-01T00:00:00Z'));
  alice = await t.newUser('alice');
  bob = await t.newUser('bob');
  await alice.put('/api/v1/currencies/ALICECOIN', { name: 'Alice coin', precision: 4 });
  await alice.put(`/api/v1/accounts/${fx.account}`, {
    name: 'Alice main',
    type: 'Cash',
    defaultCurrency: 'EUR',
    initialBalance: '1000',
  });
  await alice.put(`/api/v1/accounts/${fx.account2}`, {
    name: 'Alice other',
    type: 'Cash',
    defaultCurrency: 'EUR',
  });
  fx.groceries = (await alice.get('/api/v1/categories')).body.find(
    (c: any) => c.name === 'Groceries',
  ).id;
  await alice.put(`/api/v1/categories/${fx.category}`, { kind: 'expense', name: 'Alice only' });
  await alice.put(`/api/v1/transactions/${fx.tx}`, {
    type: 'expense',
    accountId: fx.account,
    currency: 'EUR',
    amount: '500',
    occurredAt: '2026-10-02T10:00:00Z',
    categoryId: fx.groceries,
    name: 'private purchase',
  });
  await alice.put('/api/v1/budget', {
    periodicity: 'monthly',
    items: [{ categoryId: null, currency: 'EUR', amount: '1000' }],
  });
  fx.apiKeyId = (await alice.post('/api/v1/api-keys', { name: 'a' })).body.id;
  fx.group = (await alice.post('/api/v1/groups', { name: 'Alice crew' })).body.id;
  const invite = (
    await alice.post(`/api/v1/groups/${fx.group}/invites`, {
      role: 'editor',
      email: 'carol@example.com',
    })
  ).body;
  fx.inviteId = invite.id;
  fx.inviteToken = invite.token;
  t.clock.now = new Date('2026-10-25T12:00:00Z');
});
afterAll(() => t.close());

const denied = (r: Reply) =>
  expect([403, 404], `got ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`).toContain(r.status);
const noLeak = (r: Reply) => {
  expect(r.status).toBeLessThan(500);
  const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
  for (const secret of [
    fx.account,
    fx.account2,
    fx.tx,
    fx.category,
    'private purchase',
    'Alice main',
    'ALICECOIN',
    fx.apiKeyId,
    fx.group,
    'Alice crew',
    fx.inviteId,
    fx.inviteToken,
  ]) {
    expect(text).not.toContain(secret);
  }
};

/** What happens when bob (another user) calls each route aimed at alice's data. */
const crossUser: Record<string, () => Promise<void>> = {
  'GET /api/v1/me': async () => expect((await bob.get('/api/v1/me')).body.username).toBe('bob'),
  'GET /api/v1/settings': async () => {
    await alice.put('/api/v1/settings', { timezone: 'Asia/Tokyo' });
    expect((await bob.get('/api/v1/settings')).body.timezone).toBe('UTC');
  },
  'PUT /api/v1/settings': async () => {
    await alice.put('/api/v1/settings', { timezone: 'Asia/Tokyo' });
    await bob.put('/api/v1/settings', { timezone: 'Europe/Rome' });
    expect((await alice.get('/api/v1/settings')).body.timezone).toBe('Asia/Tokyo');
  },
  'GET /api/v1/api-keys': async () => noLeak(await bob.get('/api/v1/api-keys')),
  'GET /api/v1/auth/methods': async () => {
    const oidcOnly = await t.newUser('oidc_only');
    await t.rt.deps.db.delete(account).where(eq(account.userId, oidcOnly.userId!));
    const result = await oidcOnly.get(`/api/v1/auth/methods?userId=${bob.userId}`);
    expect(result.body).toEqual({ hasPassword: false });
  },
  // An API key is not a cookie session, and nothing changes for alice.
  'POST /api/v1/auth/logout': async () => {
    expect((await bob.post('/api/v1/auth/logout')).status).toBe(401);
    expect((await alice.get('/api/v1/me')).status).toBe(200);
  },
  'POST /api/v1/auth/provider-logout': async () => {
    expect((await bob.post('/api/v1/auth/provider-logout')).status).toBe(401);
    expect((await alice.get('/api/v1/me')).status).toBe(200);
  },
  'POST /api/v1/auth/password': async () => {
    const r = await bob.post('/api/v1/auth/password', {
      currentPassword: 'password-123',
      newPassword: 'hijacked-123',
    });
    expect(r.status).toBe(401);
    const login = await t.anonymous.post('/api/v1/auth/login', {
      username: 'alice',
      password: 'password-123',
    });
    expect(login.status).toBe(200);
  },
  'GET /api/v1/suggestions': async () => {
    for (const kind of ['name', 'tag', 'accountType']) {
      noLeak(await bob.get(`/api/v1/suggestions?kind=${kind}`));
    }
  },
  'POST /api/v1/api-keys': async () => {
    const k = await bob.post('/api/v1/api-keys', { name: 'bobs' });
    expect((await alice.get('/api/v1/api-keys')).body.some((x: any) => x.id === k.body.id)).toBe(
      false,
    );
  },
  'DELETE /api/v1/api-keys/{id}': async () => {
    denied(await bob.delete(`/api/v1/api-keys/${fx.apiKeyId}`));
    expect((await alice.get('/api/v1/api-keys')).body.some((x: any) => x.id === fx.apiKeyId)).toBe(
      true,
    );
  },

  'GET /api/v1/currencies': async () => noLeak(await bob.get('/api/v1/currencies')),
  'PUT /api/v1/currencies/{code}': async () => {
    await bob.put('/api/v1/currencies/ALICECOIN', { name: 'Hijacked', precision: 0 });
    const mine = (await alice.get('/api/v1/currencies')).body.find(
      (c: any) => c.code === 'ALICECOIN',
    );
    expect(mine).toMatchObject({ name: 'Alice coin', precision: 4 });
  },
  'DELETE /api/v1/currencies/{code}': async () => {
    // Currencies are per owner: bob can only ever touch his own ALICECOIN, if he has one.
    expect([204, 403, 404]).toContain((await bob.delete('/api/v1/currencies/ALICECOIN')).status);
    expect(
      (await alice.get('/api/v1/currencies')).body.some((c: any) => c.code === 'ALICECOIN'),
    ).toBe(true);
  },

  'GET /api/v1/categories': async () => noLeak(await bob.get('/api/v1/categories')),
  'PUT /api/v1/categories/{id}': async () => {
    denied(
      await bob.put(`/api/v1/categories/${fx.category}`, { kind: 'expense', name: 'Hijacked' }),
    );
    expect(
      (await alice.get('/api/v1/categories')).body.find((c: any) => c.id === fx.category).name,
    ).toBe('Alice only');
  },
  'POST /api/v1/categories/reorder': async () => {
    const aliceOrder = (await alice.get('/api/v1/categories')).body
      .filter(
        (c: any) => c.ownerId === alice.userId && c.kind === 'expense' && !c.parentId && !c.system,
      )
      .map((c: any) => c.id);
    denied(
      await bob.post('/api/v1/categories/reorder', {
        ownerType: 'user',
        ownerId: alice.userId,
        kind: 'expense',
        ids: [...aliceOrder].reverse(),
      }),
    );
    expect(
      (await alice.get('/api/v1/categories')).body
        .filter(
          (c: any) =>
            c.ownerId === alice.userId && c.kind === 'expense' && !c.parentId && !c.system,
        )
        .map((c: any) => c.id),
    ).toEqual(aliceOrder);
  },
  'DELETE /api/v1/categories/{id}': async () => {
    denied(await bob.delete(`/api/v1/categories/${fx.category}`));
    expect(
      (await alice.get('/api/v1/categories')).body.some((c: any) => c.id === fx.category),
    ).toBe(true);
  },

  'GET /api/v1/categories/{id}/usage': async () => {
    denied(await bob.get(`/api/v1/categories/${fx.category}/usage`));
  },

  'GET /api/v1/accounts': async () => noLeak(await bob.get('/api/v1/accounts')),
  'GET /api/v1/accounts/{id}/usage': async () => {
    denied(await bob.get(`/api/v1/accounts/${fx.account}/usage`));
  },
  'PUT /api/v1/accounts/{id}': async () => {
    denied(
      await bob.put(`/api/v1/accounts/${fx.account}`, {
        name: 'Hijacked',
        type: 'Cash',
        defaultCurrency: 'EUR',
      }),
    );
    expect(
      (await alice.get('/api/v1/accounts')).body.find((a: any) => a.id === fx.account).name,
    ).toBe('Alice main');
  },
  'DELETE /api/v1/accounts/{id}': async () => {
    denied(await bob.delete(`/api/v1/accounts/${fx.account}`));
    expect((await alice.get('/api/v1/accounts')).body.some((a: any) => a.id === fx.account)).toBe(
      true,
    );
  },

  'GET /api/v1/transactions': async () => {
    noLeak(await bob.get('/api/v1/transactions'));
    const filtered = await bob.get(`/api/v1/transactions?accountId=${fx.account}`);
    noLeak(filtered);
    expect(filtered.body.items).toEqual([]);
  },
  'GET /api/v1/transactions/export.csv': async () =>
    noLeak(await bob.get('/api/v1/transactions/export.csv')),
  'POST /api/v1/transactions/import': async () => {
    const csv =
      'datetime,type,name,source_account,source_currency,source_amount,owner\r\n' +
      '2026-10-02T10:00:00Z,expense,intruder,Alice main,EUR,1.00,alice\r\n';
    const target = `ownerType=user&ownerId=${alice.userId}`;
    denied(await bob.postCsv(`/api/v1/transactions/import?${target}`, csv));
    const r = await bob.postCsv('/api/v1/transactions/import', csv);
    expect(r.body.failed.map((f: any) => f.code)).toEqual(['unknown_owner']);
    expect(
      (await alice.get('/api/v1/transactions')).body.items.map((i: any) => i.name),
    ).not.toContain('intruder');
  },
  'POST /api/v1/transactions/import/preview': async () => {
    const csv =
      'datetime,type,name,source_account,source_currency,source_amount\r\n' +
      '2026-10-02T10:00:00Z,expense,intruder,Alice main,EUR,1.00\r\n';
    denied(
      await bob.postCsv(
        `/api/v1/transactions/import/preview?ownerType=user&ownerId=${alice.userId}`,
        csv,
      ),
    );
  },
  'GET /api/v1/transactions/{id}': async () =>
    denied(await bob.get(`/api/v1/transactions/${fx.tx}`)),
  'PUT /api/v1/transactions/{id}': async () => {
    const own = randomUUID();
    await bob.put(`/api/v1/accounts/${own}`, { name: 'Bob', type: 'Cash', defaultCurrency: 'EUR' });
    const body = {
      type: 'expense',
      currency: 'EUR',
      amount: '1',
      occurredAt: '2026-10-02T10:00:00Z',
    };
    denied(await bob.put(`/api/v1/transactions/${fx.tx}`, { ...body, accountId: own }));
    denied(
      await bob.put(`/api/v1/transactions/${randomUUID()}`, { ...body, accountId: fx.account }),
    );
    denied(
      await bob.put(`/api/v1/transactions/${randomUUID()}`, {
        ...body,
        type: 'transfer',
        accountId: own,
        destinationAccountId: fx.account,
      }),
    );
    expect((await alice.get(`/api/v1/transactions/${fx.tx}`)).body.amount).toBe('500');
  },
  'DELETE /api/v1/transactions/{id}': async () => {
    denied(await bob.delete(`/api/v1/transactions/${fx.tx}`));
    expect((await alice.get(`/api/v1/transactions/${fx.tx}`)).status).toBe(200);
  },
  'GET /api/v1/search': async () => noLeak(await bob.get('/api/v1/search?q=private')),

  'GET /api/v1/balances': async () => noLeak(await bob.get('/api/v1/balances')),
  'GET /api/v1/calendar': async () => {
    const cal = (await bob.get('/api/v1/calendar?month=2026-10')).body;
    expect(cal.totals).toEqual({ earnings: [], expenses: [], net: [] });
  },
  'GET /api/v1/budget': async () => {
    denied(await bob.get('/api/v1/budget'));
    denied(await bob.get(`/api/v1/budget?ownerType=user&ownerId=${alice.userId}`));
    denied(await bob.get(`/api/v1/budget?ownerType=group&ownerId=${fx.group}`));
  },
  'PUT /api/v1/budget': async () => {
    const r = await bob.put('/api/v1/budget', {
      periodicity: 'monthly',
      items: [{ categoryId: fx.category, currency: 'EUR', amount: '5' }],
    });
    expect(r.status).toBe(422);
    const own = await bob.put('/api/v1/budget', {
      periodicity: 'yearly',
      items: [{ categoryId: null, currency: 'EUR', amount: '5' }],
    });
    expect(own.status).toBe(200);
    expect((await alice.get('/api/v1/budget')).body.periodicity).toBe('monthly');
  },
  'DELETE /api/v1/budget': async () => {
    expect((await bob.delete('/api/v1/budget')).status).toBeLessThan(500);
    expect((await alice.get('/api/v1/budget')).status).toBe(200);
  },
  'GET /api/v1/budget/status': async () => {
    const r = await bob.get('/api/v1/budget/status');
    noLeak(r);
    expect(r.body.rows?.every((row: any) => row.spent === '0') ?? true).toBe(true);
    denied(await bob.get(`/api/v1/budget/status?ownerType=user&ownerId=${alice.userId}`));
  },
  'GET /api/v1/statistics': async () => {
    const r = await bob.get('/api/v1/statistics?currency=EUR');
    expect(r.body).toMatchObject({ expenses: [], earnings: [] });
  },
  'GET /api/v1/statistics/transactions': async () => {
    const r = await bob.get('/api/v1/statistics/transactions?currency=EUR&kind=expense');
    expect(r.body).toEqual({ items: [] });
  },

  'GET /api/v1/groups': async () => noLeak(await bob.get('/api/v1/groups')),
  'POST /api/v1/groups': async () => {
    const made = await bob.post('/api/v1/groups', { name: 'Bob crew' });
    expect(made.status).toBe(201);
    expect((await alice.get('/api/v1/groups')).body.some((g: any) => g.id === made.body.id)).toBe(
      false,
    );
  },
  'GET /api/v1/groups/{id}': async () => denied(await bob.get(`/api/v1/groups/${fx.group}`)),
  'PUT /api/v1/groups/{id}': async () => {
    denied(await bob.put(`/api/v1/groups/${fx.group}`, { name: 'Hijacked' }));
    expect((await alice.get(`/api/v1/groups/${fx.group}`)).body.name).toBe('Alice crew');
  },
  'DELETE /api/v1/groups/{id}': async () => {
    denied(await bob.delete(`/api/v1/groups/${fx.group}`));
    expect((await alice.get(`/api/v1/groups/${fx.group}`)).status).toBe(200);
  },
  'POST /api/v1/groups/{id}/leave': async () =>
    denied(await bob.post(`/api/v1/groups/${fx.group}/leave`)),
  'GET /api/v1/groups/{id}/members': async () =>
    denied(await bob.get(`/api/v1/groups/${fx.group}/members`)),
  'POST /api/v1/groups/{id}/members': async () => {
    denied(
      await bob.post(`/api/v1/groups/${fx.group}/members`, { userId: bob.userId, role: 'editor' }),
    );
    expect((await alice.get(`/api/v1/groups/${fx.group}/members`)).body).toHaveLength(1);
  },
  'PUT /api/v1/groups/{id}/members/{userId}': async () =>
    denied(await bob.put(`/api/v1/groups/${fx.group}/members/${alice.userId}`, { role: 'viewer' })),
  'DELETE /api/v1/groups/{id}/members/{userId}': async () => {
    denied(await bob.delete(`/api/v1/groups/${fx.group}/members/${alice.userId}`));
    expect((await alice.get(`/api/v1/groups/${fx.group}/members`)).body).toHaveLength(1);
  },
  'GET /api/v1/groups/{id}/invites': async () =>
    noLeak(await bob.get(`/api/v1/groups/${fx.group}/invites`)),
  'POST /api/v1/groups/{id}/invites': async () =>
    denied(await bob.post(`/api/v1/groups/${fx.group}/invites`, { role: 'editor' })),
  'DELETE /api/v1/groups/{id}/invites/{inviteId}': async () => {
    denied(await bob.delete(`/api/v1/groups/${fx.group}/invites/${fx.inviteId}`));
    expect((await alice.get(`/api/v1/groups/${fx.group}/invites`)).body).toHaveLength(1);
  },
  // The invite is bound to another email address, so bob cannot claim it.
  'POST /api/v1/join/{token}': async () => {
    denied(await bob.post(`/api/v1/join/${fx.inviteToken}`));
    expect((await alice.get(`/api/v1/groups/${fx.group}/members`)).body).toHaveLength(1);
  },
  'GET /api/v1/owners': async () => noLeak(await bob.get('/api/v1/owners')),
  'GET /api/v1/shares': async () => noLeak(await bob.get('/api/v1/shares')),
  // Only your own personal accounts can be shared, and only your own shares can be removed.
  'PUT /api/v1/shares/{recipientId}': async () => {
    const r = await bob.put(`/api/v1/shares/${alice.userId}`, { accountIds: [fx.account] });
    expect(r.status).toBe(422);
    noLeak(r);
  },
  'DELETE /api/v1/shares/{recipientId}': async () => {
    denied(await bob.delete(`/api/v1/shares/${alice.userId}`));
  },
  'POST /api/v1/users/lookup': async () => {
    const r = await bob.post('/api/v1/users/lookup', { query: 'alice' });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['id', 'name', 'username']);
  },
  'GET /api/v1/push/config': async () =>
    expect((await bob.get('/api/v1/push/config')).body).toEqual({
      enabled: false,
      publicKey: null,
    }),
  'PUT /api/v1/push/subscriptions': async () => {
    const r = await bob.put('/api/v1/push/subscriptions', {
      endpoint: 'https://push.example/bob',
      keys: { p256dh: 'k', auth: 'a' },
    });
    expect(r.status).toBe(204);
  },
  // Removal is scoped to the caller, so alice's endpoint stays registered.
  'DELETE /api/v1/push/subscriptions': async () => {
    await alice.put('/api/v1/push/subscriptions', {
      endpoint: 'https://push.example/alice',
      keys: { p256dh: 'k', auth: 'a' },
    });
    await bob.delete('/api/v1/push/subscriptions?endpoint=https%3A%2F%2Fpush.example%2Falice');
    const rows = await t.rt.deps.db.select().from(pushSubscriptions);
    expect(rows.filter((s) => s.userId === alice.userId)).toHaveLength(1);
  },
  'GET /api/v1/notifications': async () => noLeak(await bob.get('/api/v1/notifications')),
  // Only reaches the caller's own devices; push is off in this harness.
  'POST /api/v1/push/test': async () =>
    expect((await bob.post('/api/v1/push/test')).status).toBe(422),
  'POST /api/v1/notifications/read': async () => {
    const [mine] = await t.rt.deps.db
      .insert(notifications)
      .values({ userId: alice.userId!, type: 'group_invite', payload: {} })
      .returning();
    expect((await bob.post('/api/v1/notifications/read')).status).toBe(204);
    const [after] = await t.rt.deps.db
      .select()
      .from(notifications)
      .where(eq(notifications.id, mine!.id));
    expect(after!.readAt).toBeNull();
  },
  'POST /api/v1/sync/transactions': async () => {
    const r = await bob.post('/api/v1/sync/transactions', {
      operations: [
        {
          id: fx.tx,
          clientUpdatedAt: '2026-10-25T12:00:00Z',
          transaction: {
            type: 'expense',
            accountId: fx.account,
            currency: 'EUR',
            amount: '1',
            occurredAt: '2026-10-02T10:00:00Z',
          },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ status: 'rejected', transaction: null });
    expect((await alice.get(`/api/v1/transactions/${fx.tx}`)).body.amount).toBe('500');
  },
};

describe('permission matrix', () => {
  it('knows every route in the OpenAPI spec', () => {
    const covered = new Set([...Object.keys(crossUser), ...PUBLIC]);
    const adminOnly = operations
      .filter((o) => o.path.startsWith('/api/v1/admin'))
      .map((o) => o.key);
    const missing = operations
      .map((o) => o.key)
      .filter((k) => !covered.has(k) && !adminOnly.includes(k));
    expect(missing, 'add these routes to the cross-user permission matrix').toEqual([]);
  });

  it('marks exactly the intended routes as public', () => {
    expect(
      operations
        .filter((o) => !o.secured)
        .map((o) => o.key)
        .sort(),
    ).toEqual([...PUBLIC].sort());
  });

  describe.each(operations.filter((o) => o.secured))('$key', ({ key, method, path }) => {
    const concrete = path.replace(/\{[^}]+\}/g, (m) => (m === '{id}' ? randomUUID() : 'x'));

    it('rejects anonymous callers', async () => {
      const r = await t.anonymous.request(
        method,
        concrete,
        ['POST', 'PUT'].includes(method) ? {} : undefined,
      );
      expect(r.status).toBe(401);
    });

    if (path.startsWith('/api/v1/admin')) {
      it('is denied to non-admin users', async () => {
        const r = await alice.request(
          method,
          concrete,
          ['POST', 'PUT'].includes(method) ? {} : undefined,
        );
        // Body validation runs before the handler, so an empty body may yield 400; the handler itself yields 403.
        expect([400, 403]).toContain(r.status);
      });
      it('works for the administrator', async () => {
        const r = await t.admin.get('/api/v1/admin/users');
        expect(r.status).toBe(200);
      });
    } else {
      it("cannot reach another user's data", async () => {
        const check = crossUser[key];
        expect(check, `no cross-user check for ${key}`).toBeDefined();
        await check!();
      });
    }
  });
});

describe('authorization core', () => {
  const actor = (over: Partial<Actor> = {}): Actor => ({
    userId: 'u1',
    isAdmin: false,
    memberships: [],
    shares: [],
    ...over,
  });
  const g = 'group-1';

  it('owners can do everything with their own rows; strangers nothing', () => {
    for (const action of ['read', 'write', 'manage'] as const) {
      expect(can(actor(), action, { ownerType: 'user', ownerId: 'u1' })).toBe(true);
      expect(can(actor(), action, { ownerType: 'user', ownerId: 'u2' })).toBe(false);
    }
  });

  it('the app administrator gets no access to other users data', () => {
    expect(can(actor({ isAdmin: true }), 'read', { ownerType: 'user', ownerId: 'u2' })).toBe(false);
  });

  it('group roles: viewer reads, editor writes, admin manages', () => {
    const r = { ownerType: 'group' as const, ownerId: g };
    const as = (role: 'viewer' | 'editor' | 'admin') =>
      actor({ memberships: [{ groupId: g, role }] });
    expect(['read', 'write', 'manage'].map((a) => can(as('viewer'), a as any, r))).toEqual([
      true,
      false,
      false,
    ]);
    expect(['read', 'write', 'manage'].map((a) => can(as('editor'), a as any, r))).toEqual([
      true,
      true,
      false,
    ]);
    expect(['read', 'write', 'manage'].map((a) => can(as('admin'), a as any, r))).toEqual([
      true,
      true,
      true,
    ]);
    expect(can(actor(), 'read', r)).toBe(false);
  });

  it('shares are read-only and can be limited to some accounts', () => {
    const all = actor({ shares: [{ ownerUserId: 'u2', accountIds: null }] });
    const some = actor({ shares: [{ ownerUserId: 'u2', accountIds: ['a1'] }] });
    expect(can(all, 'read', { ownerType: 'user', ownerId: 'u2' })).toBe(true);
    expect(can(all, 'write', { ownerType: 'user', ownerId: 'u2' })).toBe(false);
    expect(can(some, 'read', { ownerType: 'user', ownerId: 'u2', accountId: 'a1' })).toBe(true);
    expect(can(some, 'read', { ownerType: 'user', ownerId: 'u2', accountId: 'a2' })).toBe(false);
  });

  it('the scoping helper agrees with can()', () => {
    const a = actor({
      memberships: [{ groupId: g, role: 'viewer' }],
      shares: [{ ownerUserId: 'u2', accountIds: null }],
    });
    expect(visibleOwners(a, 'read')).toEqual([
      { ownerType: 'user', ownerId: 'u1' },
      { ownerType: 'group', ownerId: g },
      { ownerType: 'user', ownerId: 'u2' },
    ]);
    expect(visibleOwners(a, 'write')).toEqual([{ ownerType: 'user', ownerId: 'u1' }]);
  });
});
