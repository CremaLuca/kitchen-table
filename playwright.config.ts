import { defineConfig } from '@playwright/test';
import { E2E_URL } from './e2e/env';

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
    // Set PW_CHANNEL=msedge (or chrome) to use an installed browser instead of the downloaded one.
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
    trace: 'retain-on-failure',
    timezoneId: 'Europe/Rome',
    locale: 'en-US',
  },
});
