import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import pg from 'pg';
import * as authSchema from './auth-schema';
import * as appSchema from './schema';

export const schema = { ...authSchema, ...appSchema };
export type Schema = typeof schema;

/** Any Drizzle Postgres database (node-postgres in production, PGlite in local tests). */
export type Db = PgDatabase<PgQueryResultHKT, Schema>;

export interface DbHandle {
  db: Db;
  /** Applies pending migrations; serialized across processes. */
  migrate(migrationsFolder: string): Promise<void>;
  close(): Promise<void>;
}

// Arbitrary constant identifying the migration lock.
const MIGRATION_LOCK_ID = 7_235_001;

/** MIGRATIONS_DIR, else the nearest `packages/server/drizzle` (or `drizzle`) above the working directory. */
export function defaultMigrationsFolder(): string {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  let dir = process.cwd();
  for (;;) {
    for (const candidate of [join(dir, 'packages', 'server', 'drizzle'), join(dir, 'drizzle')]) {
      if (existsSync(join(candidate, 'meta', '_journal.json'))) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Migrations not found; set MIGRATIONS_DIR');
    dir = parent;
  }
}

export function connectPostgres(databaseUrl: string): DbHandle {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  const db = drizzle(pool, { schema });
  return {
    db,
    async migrate(migrationsFolder) {
      const lockClient = await pool.connect();
      try {
        await lockClient.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
        await migratePg(db, { migrationsFolder });
      } finally {
        await lockClient
          .query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_ID])
          .catch(() => {});
        lockClient.release();
      }
    },
    close: () => pool.end(),
  };
}
