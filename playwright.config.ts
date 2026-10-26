import { defineConfig, devices } from '@playwright/test';
import { E2E_URL } from './e2e/env';

// Set PW_CHANNEL=msedge (or chrome) to use an installed browser instead of the downloaded one.
const channel = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  // One shared database and ordered flows: tests build on each other.
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  reporter: [['list']],
  use: {
    baseURL: E2E_URL,
    ...channel,
    trace: 'retain-on-failure',
    timezoneId: 'Europe/Rome',
    locale: 'en-US',
  },
  projects: [
    // The flows create the data and the saved session the other projects reuse.
    { name: 'desktop', testMatch: 'flows.spec.ts' },
    {
      name: 'mobile',
      testMatch: 'views.spec.ts',
      dependencies: ['desktop'],
      use: { ...devices['Pixel 7'], ...channel },
    },
    {
      name: 'dark',
      testMatch: 'views.spec.ts',
      dependencies: ['desktop'],
      use: { colorScheme: 'dark' },
    },
    {
      name: 'italian',
      testMatch: 'views.spec.ts',
      dependencies: ['desktop'],
      use: { locale: 'it-IT' },
    },
  ],
});
