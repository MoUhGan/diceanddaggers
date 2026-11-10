import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

// Better Auth integration tests run ONLY against the disposable local test database.
// DATABASE_URL comes from the git-ignored apps/game-api/.env.test.local (bootstrap);
// the auth secret is a throwaway generated for this run.
const envFile = fileURLToPath(new URL('../game-api/.env.test.local', import.meta.url));
if (!existsSync(envFile)) {
  throw new Error('Missing apps/game-api/.env.test.local. Run `pnpm services:bootstrap`.');
}
const testEnv = parseEnv(readFileSync(envFile, 'utf8'));
const dbUrl = testEnv.DATABASE_URL ?? '';
const url = dbUrl ? new URL(dbUrl) : null;
if (!url || !/_test$/.test(url.pathname) || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
  throw new Error('Integration test guard refused to run: needs a local *_test database');
}

export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      DATABASE_URL: dbUrl,
      BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_URL: 'http://localhost:3000',
      NODE_ENV: 'test',
    },
  },
});
