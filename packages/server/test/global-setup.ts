import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Admin connection URL of the shared Postgres; empty = use in-process PGlite. */
    pgAdminUrl: string;
  }
}

/** One Postgres container per run; each test file creates its own database in it. */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    project.provide('pgAdminUrl', external);
    return;
  }
  try {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const container = await new PostgreSqlContainer('postgres:17-alpine').start();
    project.provide('pgAdminUrl', container.getConnectionUri());
    return async () => {
      await container.stop();
    };
  } catch (err) {
    console.warn(
      `[tests] Docker unavailable (${(err as Error).message.split('\n')[0]}); falling back to in-process PGlite. ` +
        'Set up Docker or TEST_DATABASE_URL to test against real Postgres.',
    );
    project.provide('pgAdminUrl', '');
  }
}
