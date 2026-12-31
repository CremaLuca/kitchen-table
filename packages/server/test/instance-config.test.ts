import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src';
import type { MailMessage } from '../src/mailer';
import { startTestApp, testEnv, type Client } from './harness';

const currencyList = async (client: Client, ownerId: string) => {
  const res = await client.get('/api/v1/currencies');
  return (res.body as { ownerId: string; code: string; precision: number }[])
    .filter((c) => c.ownerId === ownerId)
    .map(({ code, precision }) => [code, precision]);
};

describe('instance configuration', () => {
  it('keeps the previous behaviour when the variables are unset or empty', () => {
    const config = loadConfig({
      ...testEnv(),
      APP_NAME: '',
      DEFAULT_CURRENCIES: '',
      DEFAULT_TIMEZONE: '',
    });
    expect(config).toMatchObject({
      appName: 'Kitchen table',
      defaultCurrencies: ['EUR', 'USD'],
      defaultTimezone: undefined,
    });
  });

  it('rejects unknown currencies and timezones at startup', () => {
    expect(() => loadConfig({ ...testEnv(), DEFAULT_CURRENCIES: 'EUR,XYZ' })).toThrow(
      'DEFAULT_CURRENCIES',
    );
    expect(() => loadConfig({ ...testEnv(), DEFAULT_TIMEZONE: 'Europe/Nowhere' })).toThrow(
      'DEFAULT_TIMEZONE',
    );
  });

  it('applies name, currencies and timezone to a new instance', async () => {
    const sent: MailMessage[] = [];
    const t = await startTestApp(
      undefined,
      {
        APP_NAME: 'Casa Rossi',
        DEFAULT_CURRENCIES: 'chf, jpy,CHF',
        DEFAULT_TIMEZONE: 'Europe/Zurich',
      },
      { mailer: { send: async (m) => void sent.push(m) } },
    );
    try {
      const alice = await t.newUser('alice');
      const expected = [
        ['CHF', 2],
        ['JPY', 0],
      ];
      expect(await currencyList(alice, alice.userId!)).toEqual(expected);
      const group = (await alice.post('/api/v1/groups', { name: 'Flat' })).body;
      expect(await currencyList(alice, group.id)).toEqual(expected);

      const settings = await t.admin.get('/api/v1/admin/default-settings');
      expect(settings.body.timezone).toBe('Europe/Zurich');

      await t.admin.post('/api/v1/admin/invites', { email: 'new@example.com' });
      expect(sent.at(-1)!.subject).toContain('Casa Rossi');
    } finally {
      await t.close();
    }
  });
});
