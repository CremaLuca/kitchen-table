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

describe('login wrapper endpoints', () => {
  const cookieOf = (headers: Headers) =>
    headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
  const login = (password = ADMIN_PASSWORD, extra: Record<string, string> = {}) =>
    t.anonymous.request('POST', '/api/v1/auth/login', { username: 'admin', password }, extra);

  it('logs in, sets the cookie and returns the user', async () => {
    const r = await login();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ username: 'admin', isAdmin: true });
    const cookie = cookieOf(r.headers);
    expect(cookie).toContain('better-auth.session_token');
    const me = await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie });
    expect(me.status).toBe(200);
  });

  it('rejects wrong credentials and cross-origin logins', async () => {
    expect((await login('nope-nope-1')).status).toBe(401);
    expect((await login(ADMIN_PASSWORD, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await login(ADMIN_PASSWORD, { origin: 'http://localhost:3000' })).status).toBe(200);
  });

  it('logout clears the session', async () => {
    const cookie = cookieOf((await login()).headers);
    const out = await t.anonymous.request('POST', '/api/v1/auth/logout', {}, { cookie });
    expect(out.status).toBe(204);
    expect((await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie })).status).toBe(
      401,
    );
  });

  it('changes the password only with the current one', async () => {
    const u = await t.newUser('pwuser');
    const sign = (password: string) =>
      t.anonymous.post('/api/v1/auth/login', { username: 'pwuser', password });
    const cookie = cookieOf((await sign('password-123')).headers);
    const change = (body: object) =>
      t.anonymous.request('POST', '/api/v1/auth/password', body, { cookie });

    const bad = await change({ currentPassword: 'wrong-pass-1', newPassword: 'new-password-1' });
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({ code: 'invalid_password' });
    expect((await change({ currentPassword: 'password-123', newPassword: 'short' })).status).toBe(
      400,
    );

    const ok = await change({ currentPassword: 'password-123', newPassword: 'new-password-1' });
    expect(ok.status).toBe(204);
    expect((await sign('password-123')).status).toBe(401);
    expect((await sign('new-password-1')).status).toBe(200);
    expect((await u.get('/api/v1/me')).status).toBe(200);
  });

  it('refuses logout and password change with an API key', async () => {
    expect((await t.admin.post('/api/v1/auth/logout')).status).toBe(401);
    const r = await t.admin.post('/api/v1/auth/password', {
      currentPassword: ADMIN_PASSWORD,
      newPassword: 'whatever-123',
    });
    expect(r.status).toBe(401);
  });
});

describe('suggestions', () => {
  it('returns distinct names, tags and account types, prefix-filtered', async () => {
    const s = await t.newUser('sugg');
    const acc = '11111111-1111-4111-8111-111111111111';
    await s.put(`/api/v1/accounts/${acc}`, {
      name: 'Wallet',
      type: 'Pocket',
      defaultCurrency: 'EUR',
    });
    for (const [i, name] of ['Market', 'Market', 'Metro'].entries()) {
      await s.put(`/api/v1/transactions/00000000-0000-4000-8000-00000000000${i}`, {
        type: 'expense',
        accountId: acc,
        currency: 'EUR',
        amount: '100',
        occurredAt: '2026-10-20T10:00:00Z',
        name,
        tags: ['weekly'],
      });
    }
    expect((await s.get('/api/v1/suggestions?kind=name')).body).toEqual(['Market', 'Metro']);
    expect((await s.get('/api/v1/suggestions?kind=name&q=me')).body).toEqual(['Metro']);
    expect((await s.get('/api/v1/suggestions?kind=tag&q=wee')).body).toEqual(['weekly']);
    const types = (await s.get('/api/v1/suggestions?kind=accountType')).body;
    expect(types).toEqual([
      'Pocket',
      'cash',
      'checking',
      'savings',
      'investments',
      'benefits',
      'lending',
    ]);
    expect((await s.get('/api/v1/suggestions?kind=accountType&q=ch')).body).toEqual(['checking']);
    expect((await s.get('/api/v1/suggestions?kind=other')).status).toBe(400);
  });

  it('caps names at 10, lists top results for empty q and excludes tags', async () => {
    const s = await t.newUser('sugglimit');
    const acc = '44444444-4444-4444-8444-444444444444';
    await s.put(`/api/v1/accounts/${acc}`, {
      name: 'Wallet',
      type: 'cash',
      defaultCurrency: 'EUR',
    });
    for (let i = 0; i < 12; i++) {
      await s.put(
        `/api/v1/transactions/00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
        {
          type: 'expense',
          accountId: acc,
          currency: 'EUR',
          amount: '100',
          occurredAt: '2026-10-20T10:00:00Z',
          name: `Shop ${String(i).padStart(2, '0')}`,
          tags: i === 0 ? ['alpha', 'beta', 'gamma'] : [],
        },
      );
    }
    const names = (await s.get('/api/v1/suggestions?kind=name')).body as string[];
    expect(names).toHaveLength(10);
    expect((await s.get('/api/v1/suggestions?kind=name&q=')).body).toEqual(names);

    expect((await s.get('/api/v1/suggestions?kind=tag')).body).toEqual(['alpha', 'beta', 'gamma']);
    expect((await s.get('/api/v1/suggestions?kind=tag&exclude=alpha,gamma')).body).toEqual([
      'beta',
    ]);
  });

  it('lists a tag once when several owners have it', async () => {
    const s = await t.newUser('suggdup');
    const group = (await s.post('/api/v1/groups', { name: 'Dup crew' })).body.id as string;
    const accounts = [
      { id: '55555555-5555-4555-8555-555555555555', owner: {} },
      { id: '66666666-6666-4666-8666-666666666666', owner: { ownerType: 'group', ownerId: group } },
    ];
    for (const [i, a] of accounts.entries()) {
      await s.put(`/api/v1/accounts/${a.id}`, {
        ...a.owner,
        name: `Acc ${i}`,
        type: 'cash',
        defaultCurrency: 'EUR',
      });
      await s.put(`/api/v1/transactions/00000000-0000-4000-8000-0000000002${i}0`, {
        type: 'expense',
        accountId: a.id,
        currency: 'EUR',
        amount: '100',
        occurredAt: '2026-10-20T10:00:00Z',
        tags: ['groceries'],
      });
    }
    expect((await s.get('/api/v1/suggestions?kind=tag')).body).toEqual(['groceries']);
  });

  it('stores built-in account types as keys and custom types as typed', async () => {
    const s = await t.newUser('types');
    const put = (id: string, type: string) =>
      s.put(`/api/v1/accounts/${id}`, { name: type, type, defaultCurrency: 'EUR' });
    const a = await put('22222222-2222-4222-8222-222222222222', 'Checking account');
    const b = await put('33333333-3333-4333-8333-333333333333', ' Crypto ');
    expect(a.body.type).toBe('checking');
    expect(b.body.type).toBe('Crypto');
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
    expect(currencies.body.map((c: { code: string }) => c.code).sort()).toEqual(['EUR', 'USD']);
    const cats = await alice.get('/api/v1/categories');
    expect(
      cats.body.some((c: { system: boolean; name: string }) => c.system && c.name === 'Fees'),
    ).toBe(true);
  });
});
