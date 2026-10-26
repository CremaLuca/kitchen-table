import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN, E2E_DB_PORT, E2E_PORT, E2E_URL } from './env';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const standalone = resolve(root, 'apps/web/.next/standalone/apps/web');

async function until(check: () => Promise<boolean>, what: string, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const portOpen = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => (socket.destroy(), done(true)));
    socket.once('error', () => done(false));
  });

/** Starts the PGlite socket server, then the built standalone app; returns the teardown. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  if (!existsSync(resolve(standalone, 'server.js'))) {
    throw new Error(
      'Missing standalone build: run `pnpm --filter @kitchen-table/web build` first.',
    );
  }
  // The standalone output leaves static assets and public files out.
  cpSync(resolve(root, 'apps/web/.next/static'), resolve(standalone, '.next/static'), {
    recursive: true,
  });
  cpSync(resolve(root, 'apps/web/public'), resolve(standalone, 'public'), { recursive: true });

  const children: ChildProcess[] = [];
  const start = (args: string[], env: NodeJS.ProcessEnv) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
    children.push(child);
    return child;
  };

  start(['--import', 'tsx', 'packages/server/scripts/pglite-server.ts'], {
    ...process.env,
    PGLITE_PORT: String(E2E_DB_PORT),
  });
  await until(() => portOpen(E2E_DB_PORT), 'PGlite');

  start([resolve(standalone, 'server.js')], {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(E2E_PORT),
    HOSTNAME: '127.0.0.1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${E2E_DB_PORT}/postgres`,
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
    DEFAULT_LANGUAGE: 'en',
    PUBLIC_URL: E2E_URL,
    BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123456789',
    LOG_LEVEL: 'warn',
  });
  await until(async () => (await fetch(`${E2E_URL}/api/v1/health`)).ok, 'the app health check');

  return async () => {
    for (const child of children) child.kill();
  };
}
