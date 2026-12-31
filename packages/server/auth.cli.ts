// Config used only by the Better Auth CLI to generate src/db/auth-schema.ts.
import { createAuth } from './src/auth/auth';
import type { Db } from './src/db';

export const auth = createAuth({
  db: {} as Db,
  config: {
    authSecret: 'x'.repeat(32),
    authBaseUrl: 'http://localhost:3000',
    publicUrl: 'http://localhost:3000',
    oidcProvider: null,
  },
});
