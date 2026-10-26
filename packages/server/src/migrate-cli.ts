import { connectPostgres, defaultMigrationsFolder } from './db';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const handle = connectPostgres(url);
try {
  await handle.migrate(defaultMigrationsFolder());
  console.log('migrations applied');
} finally {
  await handle.close();
}
