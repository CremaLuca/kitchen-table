import type { OpenAPIHono } from '@hono/zod-openapi';
import { buildAuth, bootstrap } from './auth/bootstrap';
import { loadConfig } from './config';
import type { AppDeps } from './context';
import { connectPostgres, defaultMigrationsFolder, type DbHandle } from './db';
import type { AppEnv } from './http/helpers';
import { createApp } from './http/app';
import { createLogger } from './logger';

export interface Runtime {
  app: OpenAPIHono<AppEnv>;
  deps: AppDeps;
  close(): Promise<void>;
}

/** Assembles an app on an existing database handle: migrate, bootstrap, mount routes. */
export async function createRuntimeOn(
  handle: DbHandle,
  config: ReturnType<typeof loadConfig>,
  options: { now?: () => Date; migrationsFolder?: string } = {},
): Promise<Runtime> {
  const logger = createLogger(config);
  await handle.migrate(options.migrationsFolder ?? defaultMigrationsFolder());
  const auth = buildAuth(handle.db, config);
  const deps: AppDeps = {
    db: handle.db,
    config,
    logger,
    auth,
    now: options.now ?? (() => new Date()),
  };
  await bootstrap(deps);
  return { app: createApp(deps), deps, close: () => handle.close() };
}

export async function createRuntime(
  env: Record<string, string | undefined> = process.env,
): Promise<Runtime> {
  const config = loadConfig(env);
  return createRuntimeOn(connectPostgres(config.databaseUrl), config);
}

const KEY = Symbol.for('money-manager.runtime');

/** One runtime per process, shared across hot reloads and route modules. */
export function getRuntime(): Promise<Runtime> {
  const g = globalThis as unknown as Record<symbol, Promise<Runtime> | undefined>;
  g[KEY] ??= createRuntime().catch((err) => {
    g[KEY] = undefined;
    throw err;
  });
  return g[KEY];
}
