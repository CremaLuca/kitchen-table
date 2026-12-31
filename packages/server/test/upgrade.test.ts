import { sql } from 'drizzle-orm';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRuntimeOn, defaultMigrationsFolder, loadConfig } from '../src';
import { createApiKey } from '../src/services/apikeys';
import { Client, createTestHandle, testEnv } from './harness';

/** A copy of the migrations folder that stops after the migration with index `lastIdx`. */
function migrationsUpTo(lastIdx: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'kitchen-table-upgrade-'));
  cpSync(defaultMigrationsFolder(), dir, { recursive: true });
  const journalFile = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((e) => e.idx <= lastIdx);
  writeFileSync(journalFile, JSON.stringify(journal));
  return dir;
}

describe('upgrading an existing instance', () => {
  it('migrates old data and keeps it readable through the API', async () => {
    const handle = await createTestHandle({ migrated: false });
    const oldMigrations = migrationsUpTo(3);
    const account = '00000000-0000-4000-8000-000000000001';
    const category = '00000000-0000-4000-8000-000000000002';
    const transaction = '00000000-0000-4000-8000-000000000003';
    try {
      await handle.migrate(oldMigrations);
      for (const statement of [
        sql`insert into "user" (id, name, email, username, is_admin)
            values ('u1', 'Ada', 'ada@example.com', 'admin', true)`,
        sql`insert into "session" (id, user_id, token, expires_at, updated_at)
            values ('old-session', 'u1', 'old-token', '2099-01-01', now())`,
        sql`insert into default_settings (id, language, timezone) values (1, 'it', 'Europe/Rome')`,
        sql`insert into user_settings (user_id, language, timezone, first_weekday, earning_color,
              expense_color, default_view)
            values ('u1', 'it', 'Europe/Rome', 1, '#16a34a', '#dc2626', 'calendar')`,
        sql`insert into currencies (owner_type, owner_id, code, name, precision)
            values ('user', 'u1', 'EUR', 'Euro', 2)`,
        sql`insert into accounts (id, owner_type, owner_id, name, type, default_currency)
            values (${account}, 'user', 'u1', 'Bank', 'Checking account', 'EUR')`,
        sql`insert into categories (id, owner_type, owner_id, kind, name)
            values (${category}, 'user', 'u1', 'expense', 'Food')`,
        sql`insert into transactions (id, type, occurred_at, currency, amount, account_id,
              category_id)
            values (${transaction}, 'expense', '2026-01-15T12:00:00Z', 'EUR', 1234, ${account},
              ${category})`,
      ]) {
        await handle.db.execute(statement);
      }

      // Boots the current version with config values an existing instance must not pick up.
      const rt = await createRuntimeOn(
        handle,
        loadConfig({
          ...testEnv(),
          DEFAULT_TIMEZONE: 'Asia/Tokyo',
          DEFAULT_CURRENCIES: 'CHF',
        }),
        { mailer: null, push: null },
      );
      const key = await createApiKey(rt.deps, 'u1', { name: 'test' });
      const client = new Client(rt, { authorization: `Bearer ${key.key}` });

      const accounts = await client.get('/api/v1/accounts');
      expect(accounts.status).toBe(200);
      expect(accounts.body).toMatchObject([{ id: account, type: 'checking' }]);
      const stored = await client.get(`/api/v1/transactions/${transaction}`);
      expect(stored.body).toMatchObject({ amount: '1234', categoryId: category });
      const currencies = await client.get('/api/v1/currencies');
      expect(currencies.body.map((c: { code: string }) => c.code)).toEqual(['EUR']);
      const settings = await client.get('/api/v1/admin/default-settings');
      expect(settings.body).toMatchObject({ language: 'it', timezone: 'Europe/Rome' });
      const { session } = await import('../src/db/auth-schema');
      const sessions = await rt.deps.db.select().from(session);
      expect(sessions).toMatchObject([
        { id: 'old-session', token: 'old-token', loginProvider: null },
      ]);
    } finally {
      rmSync(oldMigrations, { recursive: true, force: true });
      await handle.close();
    }
  });
});
