import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const restrict = (...patterns) => ({
  'no-restricted-imports': ['error', { patterns }],
});

const pure = {
  group: [
    'node:*',
    'fs',
    'fs/*',
    'path',
    'os',
    'net',
    'http',
    'https',
    'child_process',
    'crypto',
    'stream',
    'pg',
    'drizzle-orm',
    'drizzle-orm/*',
    'hono',
    'hono/*',
    '@hono/*',
    'better-auth',
    'better-auth/*',
    'next',
    'next/*',
    'react',
    'react/*',
    'react-dom',
  ],
  message: 'packages/domain is pure: no IO, framework or database imports.',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/coverage/**',
      '**/drizzle/**',
      '**/next-env.d.ts',
      'packages/api-client/src/schema.ts',
      'openapi.json',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
  {
    files: ['**/*.test.ts', '**/test/**/*.ts', 'tests/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },

  // Layer boundaries (see plans/implementation-plan.md).
  {
    files: ['packages/domain/src/**/*.ts'],
    rules: {
      ...restrict(
        {
          group: ['@money/*', '**/packages/*'],
          message: 'packages/domain imports nothing from the workspace.',
        },
        pure,
      ),
      'no-restricted-globals': ['error', 'process', 'Buffer', 'fetch', 'require'],
    },
  },
  {
    files: ['packages/server/src/**/*.ts'],
    rules: restrict(
      {
        group: ['@money/api-client', '@money/api-client/*', '@money/web', '@money/web/*'],
        message: 'packages/server may import only @money/domain.',
      },
      {
        group: ['next', 'next/*', 'react', 'react/*', 'react-dom'],
        message: 'packages/server has no UI framework dependency.',
      },
    ),
  },
  {
    files: ['packages/api-client/src/**/*.ts'],
    rules: restrict({
      group: ['@money/*', '**/packages/*'],
      message: 'packages/api-client imports nothing from the workspace.',
    }),
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    ignores: ['apps/web/app/api/**/route.ts', 'apps/web/instrumentation.ts'],
    rules: restrict({
      group: [
        '@money/server',
        '@money/server/*',
        '@money/domain',
        '@money/domain/*',
        '**/packages/server/**',
        '**/packages/domain/**',
      ],
      message: 'apps/web reaches the backend only through @money/api-client.',
    }),
  },
);
