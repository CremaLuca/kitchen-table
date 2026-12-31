import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../src';
import { oidcAccountBelongsToIssuer } from '../src/auth/auth';
import { account, session } from '../src/db/auth-schema';
import { startTestApp, testEnv, type TestApp } from './harness';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' };
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
let issuer: string;
let nonce = '';
let email = 'new@example.com';
let subject = 'new-user';
let verified = false;
let tokenIssuer = '';
let tokenNonce = '';
let tokenAudience = 'client';
let omitIdToken = false;
let badSignature = false;
let wrongDiscoveryIssuer = false;
let server: Server;
let t: TestApp;

const cookies = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

async function login() {
  const start = await t.anonymous.post('/api/auth/sign-in/social', {
    provider: 'test-idp',
    callbackURL: '/',
    errorCallbackURL: '/login',
  });
  expect(start.status).toBe(200);
  const url = new URL(start.body.url);
  nonce = url.searchParams.get('nonce')!;
  expect(url.searchParams.get('code_challenge')).toBeTruthy();
  return t.anonymous.request(
    'GET',
    `/api/auth/callback/test-idp?code=valid&state=${encodeURIComponent(url.searchParams.get('state')!)}`,
    undefined,
    { cookie: cookies(start.headers) },
  );
}

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/.well-known/openid-configuration') {
      res.end(
        JSON.stringify({
          issuer: wrongDiscoveryIssuer ? 'http://wrong.example' : issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          end_session_endpoint: `${issuer}/logout`,
          id_token_signing_alg_values_supported: ['RS256'],
        }),
      );
      return;
    }
    if (req.url === '/jwks') {
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (req.url === '/token') {
      const now = Math.floor(Date.now() / 1000);
      const unsigned = `${encode({ alg: 'RS256', kid: 'test' })}.${encode({
        iss: tokenIssuer || issuer,
        sub: subject,
        aud: tokenAudience,
        exp: now + 300,
        iat: now,
        nonce: tokenNonce || nonce,
        email,
        email_verified: verified,
        name: 'OIDC User',
      })}`;
      const signature = sign('RSA-SHA256', Buffer.from(unsigned), keys.privateKey).toString(
        'base64url',
      );
      res.end(
        JSON.stringify({
          access_token: 'access',
          token_type: 'Bearer',
          ...(!omitIdToken
            ? { id_token: `${unsigned}.${badSignature ? 'invalid' : signature}` }
            : {}),
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No OIDC server address');
  issuer = `http://127.0.0.1:${address.port}`;
  t = await startTestApp(undefined, {
    ADMIN_EMAIL: 'admin@example.com',
    OIDC_ID: 'test-idp',
    OIDC_NAME: 'Test IdP',
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: 'client',
    OIDC_CLIENT_SECRET: 'secret',
  });
});

afterAll(async () => {
  await t?.close();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe('OIDC', () => {
  it('validates provider configuration without exposing secrets', () => {
    expect(loadConfig(testEnv()).oidcProvider).toBeNull();
    expect(() => loadConfig({ ...testEnv(), OIDC_ID: 'test' })).toThrow('must all be set together');
    expect(() => loadConfig({ ...testEnv(), OIDC_ID: 'bad id' })).toThrow('OIDC_ID');
  });

  it('rejects direct ID-token sign-in in favor of the nonce-bound code flow', async () => {
    const result = await t.anonymous.post('/api/auth/sign-in/social', {
      provider: 'test-idp',
      idToken: { token: 'example' },
    });
    expect(result.status).toBe(400);
  });

  it('exposes only provider names and provisions an unverified new user', async () => {
    const providers = await t.anonymous.get('/api/v1/auth/providers');
    expect(providers.body).toEqual([{ id: 'test-idp', name: 'Test IdP' }]);
    const result = await login();
    expect(result.status).toBe(302);
    expect(result.headers.get('location')).toBe('/');
    const cookie = cookies(result.headers);
    const me = await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email, username: null, isAdmin: false });
    const rows = await t.rt.deps.db.select().from(session).where(eq(session.userId, me.body.id));
    expect(rows[0]?.loginProvider).toBe(JSON.stringify(['test-idp', issuer]));
    const [linked] = await t.rt.deps.db
      .select()
      .from(account)
      .where(eq(account.userId, me.body.id));
    expect(oidcAccountBelongsToIssuer(linked!.accountId, issuer)).toBe(true);
    expect(oidcAccountBelongsToIssuer(linked!.accountId, `${issuer}/different`)).toBe(false);
    const methods = await t.anonymous.request('GET', '/api/v1/auth/methods', undefined, { cookie });
    expect(methods.body).toEqual({ hasPassword: false });
    expect((await t.admin.post(`/api/v1/admin/users/${me.body.id}/password-reset`)).body.code).toBe(
      'no_password',
    );
    expect(
      (await t.anonymous.request('GET', '/api/v1/settings', undefined, { cookie })).status,
    ).toBe(200);
    const categories = await t.anonymous.request('GET', '/api/v1/categories', undefined, {
      cookie,
    });
    expect(categories.body.length).toBeGreaterThan(0);
    const second = await login();
    const secondCookie = cookies(second.headers);
    expect(
      (await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie: secondCookie })).body.id,
    ).toBe(me.body.id);
    const logout = await t.anonymous.request(
      'POST',
      '/api/v1/auth/provider-logout',
      {},
      { cookie },
    );
    expect(logout.status).toBe(200);
    expect(new URL(logout.body.url).origin).toBe(issuer);
    expect((await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie })).status).toBe(
      401,
    );
    expect(
      (await t.anonymous.request('GET', '/api/v1/me', undefined, { cookie: secondCookie })).status,
    ).toBe(200);
    await t.anonymous.request('POST', '/api/v1/auth/provider-logout', {}, { cookie: secondCookie });
  });

  it('rejects unverified collisions but links a verified provider email to an existing admin', async () => {
    email = 'admin@example.com';
    subject = 'admin-subject';
    verified = false;
    expect((await login()).headers.get('location')).toContain('error=account_not_linked');
    verified = true;
    const result = await login();
    const me = await t.anonymous.request('GET', '/api/v1/me', undefined, {
      cookie: cookies(result.headers),
    });
    expect(me.body).toMatchObject({ username: 'admin', isAdmin: true });
    const passwordLogin = await t.anonymous.post('/api/v1/auth/login', {
      username: 'admin',
      password: 'admin-password-1',
    });
    const passwordLogout = await t.anonymous.request(
      'POST',
      '/api/v1/auth/provider-logout',
      {},
      {
        cookie: cookies(passwordLogin.headers),
      },
    );
    expect(passwordLogout.body.url).toBeNull();
  });

  it('rejects missing tokens and invalid signatures, nonce, issuer and audience', async () => {
    email = 'other@example.com';
    subject = 'other-user';
    omitIdToken = true;
    expect((await login()).headers.get('location')).toContain('error=');
    omitIdToken = false;
    badSignature = true;
    expect((await login()).headers.get('location')).toContain('error=');
    badSignature = false;
    tokenNonce = 'incorrect';
    expect((await login()).headers.get('location')).toContain('error=');
    tokenNonce = '';
    tokenIssuer = 'http://wrong.example';
    expect((await login()).headers.get('location')).toContain('error=');
    tokenIssuer = '';
    tokenAudience = 'wrong-client';
    expect((await login()).headers.get('location')).toContain('error=');
    tokenAudience = 'client';
  });

  it('rejects a callback without valid authorization state', async () => {
    const response = await t.anonymous.get('/api/auth/callback/test-idp?code=valid&state=invalid');
    expect(response.status).not.toBe(200);
    expect(response.headers.getSetCookie().join(';')).not.toContain('session_token=');
  });

  it('does not redirect to a discovery document with a different issuer', async () => {
    wrongDiscoveryIssuer = true;
    const other = await startTestApp(undefined, {
      OIDC_ID: 'test-idp',
      OIDC_NAME: 'Test IdP',
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: 'client',
      OIDC_CLIENT_SECRET: 'secret',
    });
    wrongDiscoveryIssuer = false;
    try {
      const start = await other.anonymous.post('/api/auth/sign-in/social', {
        provider: 'test-idp',
        callbackURL: '/',
      });
      expect(start.status).toBe(503);
      expect(start.body.code).toBe('invalid_oidc_issuer');
    } finally {
      await other.close();
    }
  });
});
