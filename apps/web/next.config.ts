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
  serverExternalPackages: ['pg', 'pino', 'nodemailer', 'web-push'],
  // SQL migrations are read from disk at startup.
  outputFileTracingIncludes: { '/api/**': ['../../packages/server/drizzle/**'] },
  poweredByHeader: false,
  async headers() {
    // The worker script itself must always be revalidated so updates reach users.
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};

export default createNextIntlPlugin('./i18n/request.ts')(config);
