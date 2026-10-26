import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/domain',
      'packages/server',
      'apps/web',
      { test: { name: 'repo', include: ['tests/**/*.test.ts'], testTimeout: 60_000 } },
    ],
  },
});
