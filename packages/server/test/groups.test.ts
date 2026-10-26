import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client; // group administrator
let bob: Client; // editor
let carol: Client; // viewer
let dave: Client; // outsider
let group: string;

const own = (c: Client) => ({ ownerType: 'user', ownerId: c.userId });
const ofGroup = () => ({ ownerType: 'group', ownerId: group });

const newAccount = async (c: Client, owner: object, name: string, currency = 'EUR') => {
  const id = randomUUID();
  const r = await c.put(`/api/v1/accounts/${id}`, {
    ...owner,
    name,
    type: 'Cash',
    defaultCurrency: currency,
  });
  return { id, status: r.status, body: r.body };
};

const spend = (c: Client, accountId: string, amount = '100') => {
  const id = randomUUID();
  return {
    id,
    send: () =>
      c.put(`/api/v1/transactions/${id}`, {
        type: 'expense',
        accountId,
        currency: 'EUR',
        amount,
        occurredAt: '2026-10-02T10:00:00Z',
      }),
  };
};

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob, carol, dave] = await Promise.all([
    t.newUser('alice'),
    t.newUser('bob'),
    t.newUser('carol'),
    t.newUser('dave'),
  ]);
  const made = await alice.post('/api/v1/groups', { name: 'Flat' });
  expect(made.status).toBe(201);
  group = made.body.id;
  for (const [c, role] of [
    [bob, 'editor'],
    [carol, 'viewer'],
  ] as const) {
    expect(
      (await alice.post(`/api/v1/groups/${group}/members`, { userId: c.userId, role })).status,
    ).toBe(200);
  }
});
afterAll(() => t.close());

describe('groups', () => {
  it('creates the group with an admin membership and seeded currencies and categories', async () => {
    expect((await alice.get('/api/v1/groups')).body.map((g: any) => [g.name, g.role])).toEqual([
      ['Flat', 'admin'],
    ]);
    const cats = (await alice.get('/api/v1/categories')).body.filter(
      (c: any) => c.ownerId === group,
    );
    expect(cats.some((c: any) => c.name === 'Groceries')).toBe(true);
    expect(cats.some((c: any) => c.system)).toBe(true);
    const curs = (await alice.get('/api/v1/currencies')).body.filter(
      (c: any) => c.ownerId === group,
    );
    expect(curs.some((c: any) => c.code === 'EUR')).toBe(true);
    expect(await dave.get(`/api/v1/groups/${group}`)).toMatchObject({ status: 404 });
  });

  it('lists owners with role and capabilities', async () => {
    const owners = (await carol.get('/api/v1/owners')).body;
    expect(owners.map((o: any) => o.relation)).toEqual(['self', 'member']);
    expect(owners[1]).toMatchObject({
      ownerId: group,
      name: 'Flat',
      role: 'viewer',
      capabilities: { write: false, manage: false },
    });
    expect((await bob.get('/api/v1/owners')).body[1].capabilities).toEqual({
      write: true,
      manage: false,
    });
    expect((await alice.get('/api/v1/owners')).body[1].capabilities).toEqual({
      write: true,
      manage: true,
    });
  });

  it('only renames for the admin and looks up users by exact name or email', async () => {
    expect((await bob.put(`/api/v1/groups/${group}`, { name: 'x' })).status).toBe(403);
    expect((await dave.put(`/api/v1/groups/${group}`, { name: 'x' })).status).toBe(404);
    const r = await alice.post('/api/v1/users/lookup', { query: 'Dave' });
    expect(r.body).toMatchObject({ id: dave.userId, username: 'dave' });
    expect((await alice.post('/api/v1/users/lookup', { query: 'dav' })).status).toBe(404);
  });

  it('cannot add the admin role or change the admin', async () => {
    expect(
      (await alice.post(`/api/v1/groups/${group}/members`, { userId: dave.userId, role: 'admin' }))
        .status,
    ).toBe(400);
    expect(
      (await alice.put(`/api/v1/groups/${group}/members/${alice.userId}`, { role: 'viewer' }))
        .status,
    ).toBe(404);
  });
});

describe('role matrix on group data', () => {
  let account: string;
  let tx: string;

  beforeAll(async () => {
    const a = await newAccount(alice, ofGroup(), 'Shared cash');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ ...ofGroup(), capabilities: { write: true, manage: true } });
    account = a.id;
    const s = spend(bob, account);
    expect((await s.send()).status).toBe(200);
    tx = s.id;
  });

  it('editors write but cannot delete or restructure', async () => {
    expect((await newAccount(bob, ofGroup(), 'Bob made')).status).toBe(200);
    expect((await bob.delete(`/api/v1/accounts/${account}`)).status).toBe(403);
    expect((await bob.delete(`/api/v1/transactions/${randomUUID()}`)).status).toBe(404);
    const cat = randomUUID();
    expect(
      (await bob.put(`/api/v1/categories/${cat}`, { ...ofGroup(), kind: 'expense', name: 'Pets' }))
        .status,
    ).toBe(200);
    expect((await bob.delete(`/api/v1/categories/${cat}`)).status).toBe(403);
    expect(
      (await bob.put('/api/v1/currencies/FLAT', { ...ofGroup(), name: 'Flat coin', precision: 2 }))
        .status,
    ).toBe(200);
    expect(
      (await bob.delete(`/api/v1/currencies/FLAT?ownerType=group&ownerId=${group}`)).status,
    ).toBe(403);
  });

  it('viewers read everything and write nothing', async () => {
    expect((await carol.get(`/api/v1/transactions/${tx}`)).status).toBe(200);
    const accounts = (await carol.get('/api/v1/accounts')).body;
    expect(accounts.find((a: any) => a.id === account).capabilities).toEqual({
      write: false,
      manage: false,
    });
    expect((await newAccount(carol, ofGroup(), 'Nope')).status).toBe(403);
    expect((await spend(carol, account).send()).status).toBe(403);
    expect((await carol.delete(`/api/v1/transactions/${tx}`)).status).toBe(403);
    expect(
      (
        await carol.put(`/api/v1/categories/${randomUUID()}`, {
          ...ofGroup(),
          kind: 'expense',
          name: 'Nope',
        })
      ).status,
    ).toBe(403);
  });

  it('hides everything from outsiders', async () => {
    expect((await dave.get(`/api/v1/transactions/${tx}`)).status).toBe(404);
    expect((await spend(dave, account).send()).status).toBe(404);
    expect((await newAccount(dave, ofGroup(), 'Nope')).status).toBe(404);
    expect(JSON.stringify((await dave.get('/api/v1/accounts')).body)).not.toContain(account);
    expect((await dave.get(`/api/v1/budget?ownerType=group&ownerId=${group}`)).status).toBe(404);
  });

  it('does not let an owner filter or an explicit owner grant access', async () => {
    const r = await dave.put(`/api/v1/accounts/${randomUUID()}`, {
      ...own(alice),
      name: 'Forged',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    expect([403, 404]).toContain(r.status);
    const half = await dave.put(`/api/v1/accounts/${randomUUID()}`, {
      ownerType: 'group',
      name: 'Half',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    expect(half.status).toBe(422);
  });

  it('keeps one budget per owner and respects roles', async () => {
    const q = `?ownerType=group&ownerId=${group}`;
    const body = {
      periodicity: 'monthly',
      items: [{ categoryId: null, currency: 'EUR', amount: '1000' }],
    };
    expect((await bob.put(`/api/v1/budget${q}`, body)).status).toBe(200);
    expect((await carol.put(`/api/v1/budget${q}`, body)).status).toBe(403);
    expect((await bob.delete(`/api/v1/budget${q}`)).status).toBe(403);
    const seen = (await carol.get(`/api/v1/budget${q}`)).body;
    expect(seen).toMatchObject({ ...ofGroup(), capabilities: { write: false, manage: false } });
    const status = await carol.get(`/api/v1/budget/status${q}&date=2026-10-25`);
    expect(status.status).toBe(200);
    expect(status.body.rows[0]).toMatchObject({ spent: '100', budget: '1000' });
    expect((await alice.get('/api/v1/budget')).status).toBe(404);
    expect((await alice.delete(`/api/v1/budget${q}`)).status).toBe(204);
  });

  it('applies a role change on the next request', async () => {
    const s = spend(bob, account, '5');
    expect((await s.send()).status).toBe(200);
    await alice.put(`/api/v1/groups/${group}/members/${bob.userId}`, { role: 'viewer' });
    expect((await spend(bob, account, '6').send()).status).toBe(403);
    expect((await bob.delete(`/api/v1/transactions/${s.id}`)).status).toBe(403);
    await alice.put(`/api/v1/groups/${group}/members/${bob.userId}`, { role: 'editor' });
    expect((await bob.delete(`/api/v1/transactions/${s.id}`)).status).toBe(204);
  });
});

describe('transfers across owners', () => {
  it('need write on both accounts and the currency on both owners', async () => {
    const mine = await newAccount(bob, own(bob), 'Bob cash');
    const flat = await newAccount(bob, ofGroup(), 'Flat pot');
    await bob.put('/api/v1/currencies/GOLD', { name: 'Gold', precision: 3 });
    await bob.put('/api/v1/currencies/GOLD', { ...ofGroup(), name: 'Gold', precision: 1 });
    const move = (from: string, to: string, currency = 'EUR') => {
      const id = randomUUID();
      return {
        id,
        send: (c: Client = bob) =>
          c.put(`/api/v1/transactions/${id}`, {
            type: 'transfer',
            accountId: from,
            destinationAccountId: to,
            currency,
            amount: '50',
            occurredAt: '2026-10-03T10:00:00Z',
          }),
      };
    };

    const ok = move(mine.id, flat.id);
    expect((await ok.send()).status).toBe(200);
    expect((await move(mine.id, flat.id, 'GOLD').send()).status).toBe(422);
    // Carol only reads the group account.
    const carolOwn = await newAccount(carol, own(carol), 'Carol cash');
    expect((await move(carolOwn.id, flat.id).send(carol)).status).toBe(403);

    // Editing or deleting needs both endpoints too.
    await alice.put(`/api/v1/groups/${group}/members/${bob.userId}`, { role: 'viewer' });
    const edit = await bob.put(`/api/v1/transactions/${ok.id}`, {
      type: 'transfer',
      accountId: mine.id,
      destinationAccountId: flat.id,
      currency: 'EUR',
      amount: '60',
      occurredAt: '2026-10-03T10:00:00Z',
    });
    expect(edit.status).toBe(403);
    expect((await bob.delete(`/api/v1/transactions/${ok.id}`)).status).toBe(403);
    await alice.put(`/api/v1/groups/${group}/members/${bob.userId}`, { role: 'editor' });
    expect((await bob.delete(`/api/v1/transactions/${ok.id}`)).status).toBe(204);
  });
});

describe('invites', () => {
  it('lets a logged-in user join once, bound to an email when given', async () => {
    const bound = await alice.post(`/api/v1/groups/${group}/invites`, {
      role: 'viewer',
      email: 'dave@example.com',
    });
    expect(bound.status).toBe(201);
    expect(bound.body.url).toBe(`http://localhost:3000/invite/${bound.body.token}`);
    const info = await t.anonymous.get(`/api/v1/invites/${bound.body.token}`);
    expect(info.body).toMatchObject({
      email: 'dave@example.com',
      group: { name: 'Flat', role: 'viewer' },
      allowsSignup: true,
    });
    // dave's account email is placeholder @users.invalid, not the bound one.
    expect((await dave.post(`/api/v1/join/${bound.body.token}`)).status).toBe(403);
    expect(
      (await alice.get(`/api/v1/groups/${group}/invites`)).body.some(
        (i: any) => i.id === bound.body.id,
      ),
    ).toBe(true);
  });

  it('first claim wins and a used link cannot be replayed', async () => {
    const open = (await alice.post(`/api/v1/groups/${group}/invites`, { role: 'viewer' })).body;
    expect((await dave.post(`/api/v1/join/${open.token}`)).status).toBe(200);
    expect((await dave.get(`/api/v1/groups/${group}`)).body.role).toBe('viewer');
    const erin = await t.newUser('erin');
    expect((await erin.post(`/api/v1/join/${open.token}`)).status).toBe(404);
    expect((await t.anonymous.get(`/api/v1/invites/${open.token}`)).status).toBe(404);
    // Leave again so later tests keep dave as an outsider.
    expect((await dave.post(`/api/v1/groups/${group}/leave`)).status).toBe(204);
    expect((await dave.get(`/api/v1/groups/${group}`)).status).toBe(404);
  });

  it('expires and can be revoked', async () => {
    const soon = (
      await alice.post(`/api/v1/groups/${group}/invites`, { role: 'viewer', expiresInHours: 1 })
    ).body;
    const revoked = (await alice.post(`/api/v1/groups/${group}/invites`, { role: 'viewer' })).body;
    expect((await alice.delete(`/api/v1/groups/${group}/invites/${revoked.id}`)).status).toBe(204);
    expect((await dave.post(`/api/v1/join/${revoked.token}`)).status).toBe(404);
    const start = t.clock.now;
    t.clock.now = new Date(start.getTime() + 2 * 3_600_000);
    expect((await dave.post(`/api/v1/join/${soon.token}`)).status).toBe(404);
    t.clock.now = start;
  });

  it('creates a new account that joins the group', async () => {
    const inv = (await alice.post(`/api/v1/groups/${group}/invites`, { role: 'editor' })).body;
    const joined = await t.anonymous.post(`/api/v1/invites/${inv.token}/accept`, {
      username: 'frank',
      password: 'password-123',
    });
    expect(joined.status).toBe(201);
    const members = (await alice.get(`/api/v1/groups/${group}/members`)).body;
    expect(members.find((m: any) => m.username === 'frank').role).toBe('editor');
    // Instance invites never belong to a group and stay in the admin list only.
    expect(
      (await t.admin.get('/api/v1/admin/invites')).body.some((i: any) => i.id === inv.id),
    ).toBe(false);
  });

  it('does not join the administrator as a lower role', async () => {
    const inv = (await alice.post(`/api/v1/groups/${group}/invites`, { role: 'viewer' })).body;
    const r = await alice.post(`/api/v1/join/${inv.token}`);
    expect(r.body).toMatchObject({ groupId: group, role: 'admin' });
    expect((await alice.get(`/api/v1/groups/${group}`)).body.role).toBe('admin');
  });

  it('can be limited to existing accounts by configuration', async () => {
    const closed = await startTestApp(undefined, { GROUP_INVITE_SIGNUP: 'false' });
    try {
      const owner = await closed.newUser('olga');
      const g = (await owner.post('/api/v1/groups', { name: 'Closed' })).body.id;
      const inv = (await owner.post(`/api/v1/groups/${g}/invites`, { role: 'viewer' })).body;
      expect((await closed.anonymous.get(`/api/v1/invites/${inv.token}`)).body.allowsSignup).toBe(
        false,
      );
      const r = await closed.anonymous.post(`/api/v1/invites/${inv.token}/accept`, {
        username: 'newbie',
        password: 'password-123',
      });
      expect(r.status).toBe(403);
      const existing = await closed.newUser('pat');
      expect((await existing.post(`/api/v1/join/${inv.token}`)).status).toBe(200);
    } finally {
      await closed.close();
    }
  });
});

describe('leaving and deleting', () => {
  it('blocks the administrator from leaving or being removed', async () => {
    expect((await alice.post(`/api/v1/groups/${group}/leave`)).body.code).toBe(
      'admin_cannot_leave',
    );
    expect((await alice.delete(`/api/v1/groups/${group}/members/${alice.userId}`)).status).toBe(
      409,
    );
  });

  it('keeps group data when a member leaves or is removed', async () => {
    const account = (await alice.get('/api/v1/accounts')).body.find(
      (a: any) => a.ownerId === group,
    );
    const s = spend(carol, account.id);
    // Carol is a viewer; make her an editor for one write, then she leaves.
    await alice.put(`/api/v1/groups/${group}/members/${carol.userId}`, { role: 'editor' });
    expect((await s.send()).status).toBe(200);
    expect((await carol.post(`/api/v1/groups/${group}/leave`)).status).toBe(204);
    expect((await carol.get(`/api/v1/transactions/${s.id}`)).status).toBe(404);
    expect((await alice.get(`/api/v1/transactions/${s.id}`)).status).toBe(200);
    expect((await carol.get('/api/v1/accounts')).body.some((a: any) => a.ownerId === group)).toBe(
      false,
    );
    expect((await alice.delete(`/api/v1/groups/${group}/members/${bob.userId}`)).status).toBe(204);
    expect((await bob.get(`/api/v1/groups/${group}`)).status).toBe(404);
    expect((await alice.get(`/api/v1/transactions/${s.id}`)).status).toBe(200);
  });

  it('deletes the group with everything it owns and nothing else', async () => {
    const made = (await bob.post('/api/v1/groups', { name: 'Doomed' })).body.id;
    const doomed = { ownerType: 'group', ownerId: made };
    const parent = randomUUID();
    await bob.put(`/api/v1/categories/${parent}`, { ...doomed, kind: 'expense', name: 'Parent' });
    await bob.put(`/api/v1/categories/${randomUUID()}`, {
      ...doomed,
      kind: 'expense',
      name: 'Child',
      parentId: parent,
    });
    const acc = await newAccount(bob, doomed, 'Doomed cash');
    const mine = await newAccount(bob, own(bob), 'Survivor');
    const spent = spend(bob, acc.id);
    await spent.send();
    const rep = randomUUID();
    await bob.put(`/api/v1/transactions/${rep}`, {
      type: 'expense',
      accountId: acc.id,
      currency: 'EUR',
      amount: '1',
      occurredAt: '2026-10-03T10:00:00Z',
      repeat: { frequency: 'weekly' },
    });
    await bob.put(`/api/v1/budget?ownerType=group&ownerId=${made}`, {
      periodicity: 'monthly',
      items: [{ categoryId: null, currency: 'EUR', amount: '10' }],
    });
    const survivorTx = spend(bob, mine.id);
    await survivorTx.send();
    const invite = (await bob.post(`/api/v1/groups/${made}/invites`, { role: 'viewer' })).body;

    expect((await alice.delete(`/api/v1/groups/${made}`)).status).toBe(404);
    expect((await bob.delete(`/api/v1/groups/${made}`)).status).toBe(204);

    expect((await bob.get(`/api/v1/groups/${made}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/transactions/${spent.id}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/budget?ownerType=group&ownerId=${made}`)).status).toBe(404);
    expect((await bob.get('/api/v1/categories')).body.some((c: any) => c.ownerId === made)).toBe(
      false,
    );
    expect((await bob.get('/api/v1/currencies')).body.some((c: any) => c.ownerId === made)).toBe(
      false,
    );
    expect((await dave.post(`/api/v1/join/${invite.token}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/transactions/${survivorTx.id}`)).status).toBe(200);
    // Other groups are untouched.
    expect((await alice.get(`/api/v1/groups/${group}`)).status).toBe(200);
  });
});
