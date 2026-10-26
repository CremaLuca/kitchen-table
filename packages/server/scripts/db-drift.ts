// Fails when src/db/schema.ts needs a migration that was not generated (`pnpm db:generate`).
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as authSchema from '../src/db/auth-schema';
import * as schema from '../src/db/schema';

const meta = resolve(dirname(fileURLToPath(import.meta.url)), '../drizzle/meta');
const latest = readdirSync(meta)
  .filter((f) => f.endsWith('_snapshot.json'))
  .sort()
  .at(-1);
if (!latest) throw new Error('No migration snapshot found');

const previous = JSON.parse(readFileSync(resolve(meta, latest), 'utf8'));
const current = generateDrizzleJson({ ...authSchema, ...schema }, previous.id);
const statements = await generateMigration(previous, current);

if (statements.length > 0) {
  console.error(
    `Schema drift: src/db/schema.ts differs from ${latest}. Run \`pnpm db:generate\` and commit the migration.\n${statements.join('\n')}`,
  );
  process.exit(1);
}
console.log(`schema matches ${latest}`);
