import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Admin connection URL of the shared Postgres; empty = use in-process PGlite. */
    pgAdminUrl: string;
    /** Migrated PGlite data dir (tar); each test database is restored from it. Empty with Postgres. */
    pgliteTemplate: string;
  }
}

/** Cheap guess, so a machine without Docker skips the slow testcontainers import. */
function dockerMayExist(): boolean {
  if (process.env.DOCKER_HOST || process.env.TESTCONTAINERS_HOST_OVERRIDE) return true;
  const uid = process.getuid?.() ?? 0;
  const candidates =
    process.platform === 'win32'
      ? ['\\\\.\\pipe\\docker_engine']
      : [
          '/var/run/docker.sock',
          join(homedir(), '.docker', 'run', 'docker.sock'),
          join(homedir(), '.colima', 'default', 'docker.sock'),
          join(homedir(), '.rd', 'docker.sock'),
          `/run/user/${uid}/docker.sock`,
          `/run/user/${uid}/podman/podman.sock`,
        ];
  return (
    existsSync(join(homedir(), '.testcontainers.properties')) ||
    candidates.some((p) => existsSync(p))
  );
}

/** Migrates once and dumps the data dir, so each test database starts in ~0.3s instead of ~3.5s. */
async function buildPgliteTemplate(): Promise<{ file: string; cleanup: () => void }> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('drizzle-orm/pglite'),
    import('drizzle-orm/pglite/migrator'),
  ]);
  const client = new PGlite();
  const dir = mkdtempSync(join(tmpdir(), 'kitchen-table-pglite-'));
  try {
    const migrationsFolder = resolve(fileURLToPath(new URL('.', import.meta.url)), '../drizzle');
    await migrate(drizzle(client), { migrationsFolder });
    const dump = await client.dumpDataDir('none');
    const file = join(dir, 'template.tar');
    writeFileSync(file, Buffer.from(await dump.arrayBuffer()));
    return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  } finally {
    await client.close();
  }
}

/** One Postgres container per run; each test file creates its own database in it. */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    project.provide('pgAdminUrl', external);
    project.provide('pgliteTemplate', '');
    return;
  }
  if (dockerMayExist()) {
    try {
      const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
      const container = await new PostgreSqlContainer('postgres:17-alpine').start();
      project.provide('pgAdminUrl', container.getConnectionUri());
      project.provide('pgliteTemplate', '');
      return async () => {
        await container.stop();
      };
    } catch (err) {
      console.warn(
        `[tests] Docker unavailable (${(err as Error).message.split('\n')[0]}); falling back to in-process PGlite. ` +
          'Set up Docker or TEST_DATABASE_URL to test against real Postgres.',
      );
    }
  } else {
    console.warn(
      '[tests] No Docker found; using in-process PGlite. ' +
        'Set up Docker or TEST_DATABASE_URL to test against real Postgres.',
    );
  }
  const template = await buildPgliteTemplate();
  project.provide('pgAdminUrl', '');
  project.provide('pgliteTemplate', template.file);
  return template.cleanup;
}
