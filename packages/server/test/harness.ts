import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import pg from 'pg';
import { inject } from 'vitest';
import {
  connectPostgres,
  createRuntimeOn,
  loadConfig,
  schema,
  type Db,
  type DbHandle,
  type Runtime,
} from '../src';
import { createUser } from '../src/services/users';
import type { Mailer } from '../src/mailer';
import type { PushSender } from '../src/push';
import { createApiKey } from '../src/services/apikeys';

let pgliteTemplate: Blob | undefined;

/** A fresh, migrated database: real Postgres if available, else PGlite restored from the global template. */
export async function createTestHandle({ migrated = true } = {}): Promise<DbHandle> {
  const admin = inject('pgAdminUrl');
  if (!admin) {
    const file = migrated ? inject('pgliteTemplate') : '';
    if (file) pgliteTemplate ??= new Blob([readFileSync(file)]);
    const client = new PGlite(file ? { loadDataDir: pgliteTemplate! } : {});
    const db = drizzlePglite(client, { schema });
    return {
      db: db as unknown as Db,
      migrate: (migrationsFolder) => migratePglite(db, { migrationsFolder }),
      close: () => client.close(),
    };
  }
  const name = `t_${randomUUID().replace(/-/g, '')}`;
  const conn = new pg.Client({ connectionString: admin });
  await conn.connect();
  await conn.query(`create database ${name}`);
  await conn.end();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  return connectPostgres(url.toString());
}

export const ADMIN_PASSWORD = 'admin-password-1';

export const testEnv = (): Record<string, string> => ({
  DATABASE_URL: 'postgres://unused',
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD,
  PUBLIC_URL: 'http://localhost:3000',
  BETTER_AUTH_SECRET: 'test-secret-'.padEnd(48, 'x'),
  LOG_LEVEL: 'silent',
  DEFAULT_LANGUAGE: 'en',
});

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export class Client {
  constructor(
    private readonly rt: Runtime,
    readonly headers: Record<string, string> = {},
    readonly userId?: string,
  ) {}

  async request<T = any>(
    method: string,
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<Reply<T>> {
    const res = await this.rt.app.request(path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...this.headers,
        ...extra,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: unknown = text;
    if (res.headers.get('content-type')?.includes('json') && text) parsed = JSON.parse(text);
    return { status: res.status, body: parsed as T, headers: res.headers };
  }

  get = <T = any>(path: string) => this.request<T>('GET', path);

  /** POSTs a raw `text/csv` body. */
  async postCsv<T = any>(path: string, csv: string): Promise<Reply<T>> {
    const res = await this.rt.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'text/csv', ...this.headers },
      body: csv,
    });
    const text = await res.text();
    const json = res.headers.get('content-type')?.includes('json') && text;
    return {
      status: res.status,
      body: (json ? JSON.parse(text) : text) as T,
      headers: res.headers,
    };
  }
  put = <T = any>(path: string, body: unknown) => this.request<T>('PUT', path, body);
  post = <T = any>(path: string, body?: unknown) => this.request<T>('POST', path, body ?? {});
  delete = <T = any>(path: string) => this.request<T>('DELETE', path);
}

export interface TestApp {
  rt: Runtime;
  /** Mutable clock used by the app. */
  clock: { now: Date };
  admin: Client;
  anonymous: Client;
  newUser(username: string): Promise<Client>;
  close(): Promise<void>;
}

export async function startTestApp(
  startAt = new Date('2026-10-25T12:00:00Z'),
  env: Record<string, string> = {},
  options: { mailer?: Mailer | null; push?: PushSender | null } = {},
): Promise<TestApp> {
  const handle = await createTestHandle();
  const clock = { now: startAt };
  const rt = await createRuntimeOn(handle, loadConfig({ ...testEnv(), ...env }), {
    now: () => clock.now,
    mailer: options.mailer ?? null,
    push: options.push ?? null,
  });

  const clientFor = async (userId: string) => {
    const key = await createApiKey(rt.deps, userId, { name: 'test' });
    return new Client(rt, { authorization: `Bearer ${key.key}` }, userId);
  };

  const { listUsers } = await import('../src/services/users');
  const adminUser = (await listUsers(rt.deps)).find((u) => u.username === 'admin')!;
  return {
    rt,
    clock,
    admin: await clientFor(adminUser.id),
    anonymous: new Client(rt),
    async newUser(username) {
      const u = await createUser(rt.deps, { username, password: 'password-123' });
      return clientFor(u.id);
    },
    close: () => rt.close(),
  };
}
