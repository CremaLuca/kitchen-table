import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { accounts, categories, memberships } from '../src/db/schema';
import { startTestApp, type Client, type TestApp } from './harness';

let t: TestApp;
let alice: Client;
let bob: Client;

beforeAll(async () => {
  t = await startTestApp();
  [alice, bob] = await Promise.all([t.newUser('alice'), t.newUser('bob')]);
});
afterAll(() => t.close());

const login = (username: string, password: string) =>
  t.anonymous.post('/api/v1/auth/login', { username, password });
const tokenOf = (url: string) => url.split('/').pop()!;

describe('password reset links', () => {
  it('lets only the administrator create them', async () => {
    expect((await bob.post(`/api/v1/admin/users/${alice.userId}/password-reset`)).status).toBe(403);
    expect((await t.admin.post('/api/v1/admin/users/nobody/password-reset')).status).toBe(404);
  });

  it('sets a new password once and ends old sessions', async () => {
    const made = await t.admin.post(`/api/v1/admin/users/${alice.userId}/password-reset`);
    expect(made.status).toBe(201);
    expect(made.body.url).toBe(`http://localhost:3000/reset/${made.body.token}`);
    const token = made.body.token;

    expect((await t.anonymous.get(`/api/v1/password-resets/${token}`)).body).toMatchObject({
      username: 'alice',
    });
    expect((await login('alice', 'password-123')).status).toBe(200);
    expect((await t.anonymous.post(`/api/v1/password-resets/${token}`, { password: 'short' })).status).toBe(400);

    const done = await t.anonymous.post(`/api/v1/password-resets/${token}`, {
      password: 'brand-new-pass',
    });
    expect(done.status).toBe(204);
    expect((await login('alice', 'password-123')).status).toBe(401);
    expect((await login('alice', 'brand-new-pass')).status).toBe(200);

    // One-time only.
    expect(
      (await t.anonymous.post(`/api/v1/password-resets/${token}`, { password: 'another-pass-1' }))
        .status,
    ).toBe(404);
    expect((await t.anonymous.get(`/api/v1/password-resets/${token}`)).status).toBe(404);
  });

  it('expires and is replaced by a newer link', async () => {
    const first = (await t.admin.post(`/api/v1/admin/users/${bob.userId}/password-reset`)).body;
    const second = (await t.admin.post(`/api/v1/admin/users/${bob.userId}/password-reset`)).body;
    expect((await t.anonymous.get(`/api/v1/password-resets/${first.token}`)).status).toBe(404);
    expect((await t.anonymous.get(`/api/v1/password-resets/${second.token}`)).status).toBe(200);
    t.clock.now = new Date(t.clock.now.getTime() + 25 * 3_600_000);
    expect((await t.anonymous.get(`/api/v1/password-resets/${second.token}`)).status).toBe(404);
    expect(
      (await t.anonymous.post(`/api/v1/password-resets/${second.token}`, { password: 'late-pass-12' }))
        .status,
    ).toBe(404);
    t.clock.now = new Date(t.clock.now.getTime() - 25 * 3_600_000);
  });

  it('is never usable with a made-up token', async () => {
    expect((await t.anonymous.get(`/api/v1/password-resets/${tokenOf('x/' + randomUUID())}`)).status).toBe(404);
  });
});

describe('login throttling', () => {
  it('reports it separately from wrong credentials', async () => {
    const spy = vi
      .spyOn(t.rt.deps.auth, 'handler')
      .mockResolvedValue(
        new Response('{}', { status: 429, headers: { 'x-retry-after': '7' } }),
      );
    try {
      const r = await login('alice', 'whatever-pass');
      expect(r.status).toBe(429);
      expect(r.body).toMatchObject({ code: 'too_many_requests', details: { retryAfterSeconds: 7 } });
    } finally {
      spy.mockRestore();
    }
    expect((await login('alice', 'wrong-password')).status).toBe(401);
  });
});

describe('deleting a user', () => {
  let carol: Client;
  let dave: Client;
  let group: string;
  let groupAccount: string;
  const personal = randomUUID();

  beforeAll(async () => {
    [carol, dave] = await Promise.all([t.newUser('carol'), t.newUser('dave')]);
    group = (await carol.post('/api/v1/groups', { name: 'Crew' })).body.id;
    await carol.post(`/api/v1/groups/${group}/members`, { userId: dave.userId, role: 'editor' });
    groupAccount = randomUUID();
    await dave.put(`/api/v1/accounts/${groupAccount}`, {
      ownerType: 'group',
      ownerId: group,
      name: 'Shared pot',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    await dave.put(`/api/v1/accounts/${personal}`, {
      name: 'Dave own',
      type: 'Cash',
      defaultCurrency: 'EUR',
    });
    for (const accountId of [personal, groupAccount]) {
      await dave.put(`/api/v1/transactions/${randomUUID()}`, {
        type: 'expense',
        accountId,
        currency: 'EUR',
        amount: '100',
        occurredAt: '2026-10-02T10:00:00Z',
        name: accountId === personal ? 'private' : 'group spend',
      });
    }
    await dave.post('/api/v1/api-keys', { name: 'extra' });
  });

  it('is for the administrator, never for themselves, and 404 for strangers', async () => {
    expect((await bob.delete(`/api/v1/admin/users/${dave.userId}`)).status).toBe(403);
    expect((await t.admin.delete(`/api/v1/admin/users/${(await t.admin.get('/api/v1/me')).body.id}`)).status).toBe(409);
    expect((await t.admin.delete('/api/v1/admin/users/nobody')).status).toBe(404);
  });

  it('refuses while the user administers a group', async () => {
    const r = await t.admin.delete(`/api/v1/admin/users/${carol.userId}`);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('user_administers_groups');
  });

  it('removes personal data and memberships but keeps what went into groups', async () => {
    expect((await t.admin.delete(`/api/v1/admin/users/${dave.userId}`)).status).toBe(204);
    const db = t.rt.deps.db;
    const daveId = dave.userId!;
    expect(await db.select().from(accounts).where(eq(accounts.ownerId, daveId))).toEqual([]);
    expect(await db.select().from(categories).where(eq(categories.ownerId, daveId))).toEqual([]);
    expect(await db.select().from(memberships).where(eq(memberships.userId, daveId))).toEqual([]);
    expect((await dave.get('/api/v1/me')).status).toBe(401);
    expect((await login('dave', 'password-123')).status).toBe(401);

    const kept = (await carol.get('/api/v1/transactions')).body.items.map((x: any) => x.name);
    expect(kept).toEqual(['group spend']);
    expect((await carol.get(`/api/v1/groups/${group}/members`)).body).toHaveLength(1);
    expect((await t.admin.get('/api/v1/admin/users')).body.map((u: any) => u.username)).not.toContain('dave');
  });

  it('works once the group is gone', async () => {
    await carol.delete(`/api/v1/groups/${group}`);
    expect((await t.admin.delete(`/api/v1/admin/users/${carol.userId}`)).status).toBe(204);
  });
});
