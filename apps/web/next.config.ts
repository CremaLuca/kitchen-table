import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const config: NextConfig = {
  output: 'standalone',
  // Trace workspace packages from the monorepo root so standalone can resolve them.
  outputFileTracingRoot: root,
  transpilePackages: [
    '@kitchen-table/server',
    '@kitchen-table/domain',
    '@kitchen-table/api-client',
  ],
  serverExternalPackages: ['pg', 'pino'],
  // SQL migrations are read from disk at startup.
  outputFileTracingIncludes: { '/api/**': ['../../packages/server/drizzle/**'] },
  poweredByHeader: false,
};

export default createNextIntlPlugin('./i18n/request.ts')(config);
