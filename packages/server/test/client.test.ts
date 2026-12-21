import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApiClient } from '../../api-client/src';
import { startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

it('the generated, typed client talks to the API', async () => {
  const user = await t.newUser('clientuser');
  const apiKey = user.headers.authorization!.replace('Bearer ', '');
  const api = createApiClient({
    baseUrl: 'http://localhost',
    apiKey,
    fetch: async (req) => t.rt.app.request(req),
  });

  const id = randomUUID();
  const created = await api.PUT('/api/v1/accounts/{id}', {
    params: { path: { id } },
    body: { name: 'Wallet', type: 'Cash', defaultCurrency: 'EUR', initialBalance: '2500' },
  });
  expect(created.response.status).toBe(200);
  expect(created.data?.name).toBe('Wallet');

  const balances = await api.GET('/api/v1/balances', { params: { query: {} } });
  expect(balances.data?.accounts.find((a) => a.accountId === id)?.balances[0]).toMatchObject({
    currency: 'EUR',
    current: '2500',
  });

  const zero = await api.PUT('/api/v1/transactions/{id}', {
    params: { path: { id: randomUUID() } },
    body: {
      type: 'expense',
      accountId: id,
      occurredAt: '2026-10-01T10:00:00Z',
      currency: 'EUR',
      amount: '0',
    },
  });
  expect(zero.response.status).toBe(200);

  const bad = await api.PUT('/api/v1/transactions/{id}', {
    params: { path: { id: randomUUID() } },
    body: {
      type: 'transfer',
      accountId: id,
      destinationAccountId: randomUUID(),
      occurredAt: '2026-10-01T10:00:00Z',
      currency: 'EUR',
      amount: '0',
    },
  });
  expect(bad.response.status).toBe(422);
  expect(bad.error).toMatchObject({ code: 'invalid_amount' });

  const anonymous = createApiClient({
    baseUrl: 'http://localhost',
    fetch: async (req) => t.rt.app.request(req),
  });
  expect((await anonymous.GET('/api/v1/accounts')).response.status).toBe(401);
});
