import openapiTS, { astToString } from 'openapi-typescript';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from '../packages/server/src/openapi';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const specPath = resolve(root, 'openapi.json');
const schemaPath = resolve(root, 'packages/api-client/src/schema.ts');

const doc = buildOpenApiDocument() as Parameters<typeof openapiTS>[0];
const spec = `${JSON.stringify(doc, null, 2)}\n`;
const types = `/* Generated from openapi.json by \`pnpm openapi:generate\`. Do not edit. */\n${astToString(await openapiTS(doc))}`;

const norm = (s: string) => s.replace(/\r\n/g, '\n');
const read = (p: string) => (existsSync(p) ? norm(readFileSync(p, 'utf8')) : '');

if (process.argv.includes('--check')) {
  const stale = [
    ['openapi.json', read(specPath) !== norm(spec)],
    ['packages/api-client/src/schema.ts', read(schemaPath) !== norm(types)],
  ].filter(([, differs]) => differs);
  if (stale.length > 0) {
    console.error(
      `OpenAPI drift: ${stale.map(([n]) => n).join(', ')} differ from the code. Run \`pnpm openapi:generate\` and commit the result.`,
    );
    process.exit(1);
  }
  console.log('openapi.json and api-client types are up to date');
} else {
  writeFileSync(specPath, spec);
  writeFileSync(schemaPath, types);
  console.log('wrote openapi.json and packages/api-client/src/schema.ts');
}
