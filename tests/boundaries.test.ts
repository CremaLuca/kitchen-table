import { ESLint } from 'eslint';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const eslint = new ESLint({ cwd: root });

async function violations(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(root, filePath) });
  return result!.messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

describe('layer boundaries', () => {
  it('apps/web may import the pure domain but not the server', async () => {
    expect(
      await violations(
        'apps/web/app/page.tsx',
        `import { getRuntime } from '@kitchen-table/server';\nexport const x = getRuntime;`,
      ),
    ).toHaveLength(1);
    expect(
      await violations(
        'apps/web/app/page.tsx',
        `import { money } from '@kitchen-table/domain';\nexport const x = money;`,
      ),
    ).toEqual([]);
    expect(
      await violations(
        'apps/web/lib/x.ts',
        `import x from '../../../packages/server/src/index';\nexport default x;`,
      ),
    ).toHaveLength(1);
  });

  it('apps/web may import the api client', async () => {
    expect(
      await violations(
        'apps/web/app/page.tsx',
        `import { createApiClient } from '@kitchen-table/api-client';\nexport const x = createApiClient;`,
      ),
    ).toEqual([]);
  });

  it('the catch-all route and instrumentation hook are the only exceptions', async () => {
    const code = `import { getRuntime } from '@kitchen-table/server';\nexport const x = getRuntime;`;
    expect(await violations('apps/web/app/api/[[...route]]/route.ts', code)).toEqual([]);
    expect(await violations('apps/web/instrumentation.ts', code)).toEqual([]);
    expect(await violations('apps/web/app/api/other/page.ts', code)).toHaveLength(1);
  });

  it('packages/domain stays pure and standalone', async () => {
    expect(
      await violations(
        'packages/domain/src/x.ts',
        `import { x } from '@kitchen-table/server';\nexport { x };`,
      ),
    ).toHaveLength(1);
    expect(
      await violations(
        'packages/domain/src/x.ts',
        `import { readFileSync } from 'node:fs';\nexport { readFileSync };`,
      ),
    ).toHaveLength(1);
    expect(
      await violations('packages/domain/src/x.ts', `import pg from 'pg';\nexport { pg };`),
    ).toHaveLength(1);
    expect(
      await violations('packages/domain/src/x.ts', `import { y } from './money';\nexport { y };`),
    ).toEqual([]);
  });

  it('packages/server may import domain but not the client or UI', async () => {
    expect(
      await violations(
        'packages/server/src/x.ts',
        `import { y } from '@kitchen-table/domain';\nexport { y };`,
      ),
    ).toEqual([]);
    expect(
      await violations(
        'packages/server/src/x.ts',
        `import { y } from '@kitchen-table/api-client';\nexport { y };`,
      ),
    ).toHaveLength(1);
    expect(
      await violations(
        'packages/server/src/x.ts',
        `import React from 'react';\nexport default React;`,
      ),
    ).toHaveLength(1);
  });

  it('packages/api-client imports nothing from the workspace', async () => {
    expect(
      await violations(
        'packages/api-client/src/x.ts',
        `import { y } from '@kitchen-table/domain';\nexport { y };`,
      ),
    ).toHaveLength(1);
  });
});
