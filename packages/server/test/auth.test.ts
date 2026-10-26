import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_PASSWORD, startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

describe('startup', () => {
  it('serves health without auth', async () => {
    const r = await t.anonymous.get('/api/v1/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok' });
  });

  it('is idempotent: a second bootstrap does not duplicate the admin', async () => {
    const { bootstrap } = await import('../src/auth/bootstrap');
    await bootstrap(t.rt.deps);
    const users = await t.admin.get('/api/v1/admin/users');
    expect(users.body.filter((u: { username: string }) => u.username === 'admin')).toHaveLength(1);
  });
});

describe('authentication', () => {
  it('admin can log in with username and password and use the session', async () => {
    const login = await t.anonymous.post('/api/auth/sign-in/username', {
      username: 'admin',
      password: ADMIN_PASSWORD,
    });
    expect(login.status).toBe(200);
    const cookie = login.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    expect(cookie).toContain('better-auth.session_token');
    const me = await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ username: 'admin', isAdmin: true });
  });

  it('rejects a wrong password', async () => {
    const r = await t.anonymous.post('/api/auth/sign-in/username', {
      username: 'admin',
      password: 'nope-nope-1',
    });
    expect(r.status).toBe(401);
  });

  it('rejects anonymous and malformed credentials', async () => {
    expect((await t.anonymous.get('/api/v1/accounts')).status).toBe(401);
    const bad = await t.anonymous.request('GET', '/api/v1/accounts', undefined, {
      authorization: 'Bearer nope',
    });
    expect(bad.status).toBe(401);
    expect(bad.body).toMatchObject({ code: 'unauthorized' });
  });

  it('public sign-up is closed', async () => {
    const r = await t.anonymous.post('/api/auth/sign-up/email', {
      email: 'x@example.com',
      password: 'password-123',
      name: 'x',
    });
    expect(r.status).toBe(404);
  });

  it('seeds new users with settings, currencies and categories', async () => {
    const alice = await t.newUser('alice');
    const settings = await alice.get('/api/v1/settings');
    expect(settings.body).toMatchObject({ language: 'en', timezone: 'UTC', firstWeekday: 1 });
    const currencies = await alice.get('/api/v1/currencies');
    expect(currencies.body.find((c: { code: string }) => c.code === 'JPY')).toMatchObject({
      precision: 0,
    });
    const cats = await alice.get('/api/v1/categories');
    expect(
      cats.body.some((c: { system: boolean; name: string }) => c.system && c.name === 'Fees'),
    ).toBe(true);
  });
});
