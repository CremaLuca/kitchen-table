import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client; // group administrator
let bob: Client; // group editor
let group: string;

const ofGroup = () => ({ ownerType: 'group', ownerId: group });
const own = (c: Client) => ({ ownerType: 'user', ownerId: c.userId });

const list = async (c: Client, owner: { ownerType: string; ownerId: string | undefined }) =>
  (await c.get('/api/v1/categories')).body.filter(
    (x: any) => x.ownerType === owner.ownerType && x.ownerId === owner.ownerId,
  );

const siblings = async (
  c: Client,
  owner: { ownerType: string; ownerId: string | undefined },
  kind: string,
  parentId: string | null = null,
) =>
  (await list(c, owner)).filter(
    (x: any) => x.kind === kind && x.parentId === parentId && !x.system,
  );

const create = async (
  c: Client,
  owner: object,
  name: string,
  kind = 'expense',
  parentId: string | null = null,
) => {
  const id = randomUUID();
  const r = await c.put(`/api/v1/categories/${id}`, { ...owner, kind, name, parentId });
  expect(r.status).toBe(200);
  return r.body;
};

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob] = await Promise.all([t.newUser('alice'), t.newUser('bob')]);
  const made = await alice.post('/api/v1/groups', { name: 'Flat' });
  group = made.body.id;
  await alice.post(`/api/v1/groups/${group}/members`, { userId: bob.userId, role: 'editor' });
});

afterAll(() => t.close());

describe('category order', () => {
  it('appends new categories to the end of their sibling group', async () => {
    const before = await siblings(alice, own(alice), 'expense');
    const a = await create(alice, own(alice), 'Zzz first');
    const b = await create(alice, own(alice), 'Aaa second');
    const after = await siblings(alice, own(alice), 'expense');
    expect(after.map((x: any) => x.id)).toEqual([...before.map((x: any) => x.id), a.id, b.id]);
    expect(b.sortOrder).toBe(a.sortOrder + 1);
  });

  it('reorders siblings and lists them in that order', async () => {
    const before = await siblings(alice, own(alice), 'expense');
    const ids = before.map((x: any) => x.id).reverse();
    const r = await alice.post('/api/v1/categories/reorder', {
      kind: 'expense',
      parentId: null,
      ids,
    });
    expect(r.status).toBe(204);
    const after = await siblings(alice, own(alice), 'expense');
    expect(after.map((x: any) => x.id)).toEqual(ids);
    expect(after.map((x: any) => x.sortOrder)).toEqual(ids.map((_: string, i: number) => i));
  });

  it('keeps the system Fees category last and out of the order', async () => {
    const all = (await list(alice, own(alice))).filter((x: any) => x.kind === 'expense');
    const fees = all.filter((x: any) => x.system);
    expect(fees).toHaveLength(1);
    expect(all.at(-1).id).toBe(fees[0].id);
    const ids = [...(await siblings(alice, own(alice), 'expense')).map((x: any) => x.id)];
    const withFees = await alice.post('/api/v1/categories/reorder', {
      kind: 'expense',
      ids: [...ids, fees[0].id],
    });
    expect(withFees.status).toBe(422);
  });

  it('is a no-op on replay: unchanged rows keep updatedAt', async () => {
    const ids = (await siblings(alice, own(alice), 'earning')).map((x: any) => x.id);
    const first = await siblings(alice, own(alice), 'earning');
    expect((await alice.post('/api/v1/categories/reorder', { kind: 'earning', ids })).status).toBe(
      204,
    );
    const again = await siblings(alice, own(alice), 'earning');
    expect(again.map((x: any) => x.updatedAt)).toEqual(first.map((x: any) => x.updatedAt));
  });

  it('orders sub-categories within their parent', async () => {
    const parent = await create(alice, own(alice), 'Parent');
    const c1 = await create(alice, own(alice), 'Child b', 'expense', parent.id);
    const c2 = await create(alice, own(alice), 'Child a', 'expense', parent.id);
    const r = await alice.post('/api/v1/categories/reorder', {
      kind: 'expense',
      parentId: parent.id,
      ids: [c2.id, c1.id],
    });
    expect(r.status).toBe(204);
    const kids = await siblings(alice, own(alice), 'expense', parent.id);
    expect(kids.map((x: any) => x.id)).toEqual([c2.id, c1.id]);
  });

  it('appends a reparented category to the new sibling group', async () => {
    const parent = await create(alice, own(alice), 'Target');
    const existing = await create(alice, own(alice), 'Existing child', 'expense', parent.id);
    const moved = await create(alice, own(alice), 'Mover');
    const r = await alice.put(`/api/v1/categories/${moved.id}`, {
      ...own(alice),
      kind: 'expense',
      name: 'Mover',
      parentId: parent.id,
      updatedAt: moved.updatedAt,
    });
    expect(r.status).toBe(200);
    expect(r.body.sortOrder).toBe(existing.sortOrder + 1);
    const kids = await siblings(alice, own(alice), 'expense', parent.id);
    expect(kids.map((x: any) => x.id)).toEqual([existing.id, moved.id]);
  });

  it('rejects missing, duplicate and foreign ids', async () => {
    const ids = (await siblings(alice, own(alice), 'earning')).map((x: any) => x.id);
    const post = (body: object) =>
      alice.post('/api/v1/categories/reorder', { kind: 'earning', ...body });
    expect((await post({ ids: ids.slice(1) })).status).toBe(422);
    expect((await post({ ids: [...ids, ids[0]] })).status).toBe(422);
    expect((await post({ ids: [...ids, randomUUID()] })).status).toBe(422);
    const foreign = (await siblings(bob, own(bob), 'earning')).map((x: any) => x.id);
    expect((await post({ ids: foreign })).status).toBe(422);
    const wrongKind = (await siblings(alice, own(alice), 'expense')).map((x: any) => x.id);
    expect((await post({ ids: wrongKind })).status).toBe(422);
  });

  it('requires manage permission', async () => {
    const ids = (await siblings(bob, ofGroup(), 'expense')).map((x: any) => x.id);
    const denied = await bob.post('/api/v1/categories/reorder', {
      ...ofGroup(),
      kind: 'expense',
      ids: [...ids].reverse(),
    });
    expect(denied.status).toBe(403);
    const ok = await alice.post('/api/v1/categories/reorder', {
      ...ofGroup(),
      kind: 'expense',
      ids: [...ids].reverse(),
    });
    expect(ok.status).toBe(204);
    const after = await siblings(bob, ofGroup(), 'expense');
    expect(after.map((x: any) => x.id)).toEqual([...ids].reverse());
  });

  it("hides other users' categories", async () => {
    const ids = (await siblings(bob, own(bob), 'expense')).map((x: any) => x.id);
    const r = await alice.post('/api/v1/categories/reorder', {
      ...own(bob),
      kind: 'expense',
      ids,
    });
    expect(r.status).toBe(404);
  });
});
