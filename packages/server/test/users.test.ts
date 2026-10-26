import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apikey } from '../src/db/auth-schema';
import { ADMIN_PASSWORD, Client, startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

describe('API keys', () => {
  it('authenticate, are hashed at rest, and a revoked key is rejected', async () => {
    const alice = await t.newUser('alice');
    const created = await alice.post('/api/v1/api-keys', { name: 'laptop' });
    expect(created.status).toBe(201);
    const plaintext: string = created.body.key;
    expect(plaintext.startsWith('mm_')).toBe(true);

    const rows = await t.rt.deps.db.select().from(apikey).where(eq(apikey.id, created.body.id));
    expect(rows[0]!.key).not.toBe(plaintext);
    expect(rows[0]!.key).not.toContain(plaintext);

    const asKey = new Client(t.rt, { authorization: `Bearer ${plaintext}` });
    expect((await asKey.get('/api/v1/me')).body.username).toBe('alice');

    const listed = await alice.get('/api/v1/api-keys');
    expect(JSON.stringify(listed.body)).not.toContain(plaintext);
    expect(listed.body.some((k: { id: string }) => k.id === created.body.id)).toBe(true);

    expect((await alice.delete(`/api/v1/api-keys/${created.body.id}`)).status).toBe(204);
    expect((await asKey.get('/api/v1/me')).status).toBe(401);
    expect((await alice.delete(`/api/v1/api-keys/${created.body.id}`)).status).toBe(404);
  });

  it('expired keys are rejected', async () => {
    const bob = await t.newUser('bob');
    const created = await bob.post('/api/v1/api-keys', { name: 'short', expiresInDays: 1 });
    const key = new Client(t.rt, { authorization: `Bearer ${created.body.key}` });
    expect((await key.get('/api/v1/me')).status).toBe(200);
    // Expiry is evaluated against the wall clock inside Better Auth.
    await t.rt.deps.db
      .update(apikey)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apikey.id, created.body.id));
    expect((await key.get('/api/v1/me')).status).toBe(401);
  });
});

describe('invites', () => {
  it('are one-time, work without an email, and the first user to join wins', async () => {
    const created = await t.admin.post('/api/v1/admin/invites', {});
    expect(created.status).toBe(201);
    expect(created.body.url).toBe(`http://localhost:3000/invite/${created.body.token}`);
    const path = `/api/v1/invites/${created.body.token}`;

    expect((await t.anonymous.get(path)).status).toBe(200);
    const join = await t.anonymous.post(`${path}/accept`, {
      username: 'carol',
      password: 'password-123',
      name: 'Carol',
    });
    expect(join.status).toBe(201);
    expect(join.body).toMatchObject({ username: 'carol', name: 'Carol', isAdmin: false });

    expect(
      (await t.anonymous.post(`${path}/accept`, { username: 'dave', password: 'password-123' }))
        .status,
    ).toBe(404);
    expect((await t.anonymous.get(path)).status).toBe(404);

    const login = await t.anonymous.post('/api/auth/sign-in/username', {
      username: 'carol',
      password: 'password-123',
    });
    expect(login.status).toBe(200);
  });

  it('expire, can be revoked, and are released when the username is taken', async () => {
    const short = await t.admin.post('/api/v1/admin/invites', { expiresInHours: 1 });
    t.clock.now = new Date(t.clock.now.getTime() + 2 * 3_600_000);
    expect(
      (
        await t.anonymous.post(`/api/v1/invites/${short.body.token}/accept`, {
          username: 'erin',
          password: 'password-123',
        })
      ).status,
    ).toBe(404);
    t.clock.now = new Date(t.clock.now.getTime() - 2 * 3_600_000);

    const revoked = await t.admin.post('/api/v1/admin/invites', {});
    expect((await t.admin.delete(`/api/v1/admin/invites/${revoked.body.id}`)).status).toBe(204);
    expect((await t.anonymous.get(`/api/v1/invites/${revoked.body.token}`)).status).toBe(404);

    const taken = await t.admin.post('/api/v1/admin/invites', { email: 'frank@example.com' });
    const clash = await t.anonymous.post(`/api/v1/invites/${taken.body.token}/accept`, {
      username: 'carol',
      password: 'password-123',
    });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('username_taken');
    const ok = await t.anonymous.post(`/api/v1/invites/${taken.body.token}/accept`, {
      username: 'frank',
      password: 'password-123',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.email).toBe('frank@example.com');
  });

  it('only the administrator manages users and invites', async () => {
    const user = await t.newUser('gina');
    expect((await user.post('/api/v1/admin/invites', {})).status).toBe(403);
    expect((await user.get('/api/v1/admin/users')).status).toBe(403);
    expect(
      (await user.post('/api/v1/admin/users', { username: 'x1x', password: 'password-123' }))
        .status,
    ).toBe(403);
    const created = await t.admin.post('/api/v1/admin/users', {
      username: 'hank',
      password: 'password-123',
      language: 'it',
    });
    expect(created.status).toBe(201);
    expect(
      (await t.admin.post('/api/v1/admin/users', { username: 'HANK', password: 'password-123' }))
        .status,
    ).toBe(409);
  });
});

describe('default settings', () => {
  it('are copied to new users and later changes do not affect existing users', async () => {
    const before = await t.newUser('early');
    const updated = await t.admin.put('/api/v1/admin/default-settings', {
      timezone: 'Europe/Rome',
      language: 'it',
      firstWeekday: 0,
      expenseColor: '#ff0000',
    });
    expect(updated.status).toBe(200);
    const after = await t.newUser('late');
    expect((await after.get('/api/v1/settings')).body).toMatchObject({
      timezone: 'Europe/Rome',
      language: 'it',
      firstWeekday: 0,
      expenseColor: '#ff0000',
    });
    expect((await before.get('/api/v1/settings')).body).toMatchObject({
      timezone: 'UTC',
      language: 'en',
      firstWeekday: 1,
    });
    const cats = (await after.get('/api/v1/categories')).body as { name: string }[];
    expect(cats.some((c) => c.name === 'Spesa')).toBe(true);
    expect(
      (await t.admin.put('/api/v1/admin/default-settings', { timezone: 'Nope/Nope' })).status,
    ).toBe(422);
  });

  it('admin credentials come from env and log in', async () => {
    const r = await t.anonymous.post('/api/auth/sign-in/username', {
      username: 'admin',
      password: ADMIN_PASSWORD,
    });
    expect(r.status).toBe(200);
  });
});
