import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Migration tests run ONLY against the disposable local test database (vtt_test),
// using the git-ignored env file written by scripts/local/bootstrap.ps1.
const envFile = fileURLToPath(new URL('../../apps/game-api/.env.test.local', import.meta.url));
if (!existsSync(envFile)) {
  throw new Error('Missing apps/game-api/.env.test.local. Run `pnpm services:bootstrap`.');
}
process.loadEnvFile(envFile);

const dbUrl = process.env.DATABASE_URL ?? '';
const url = dbUrl ? new URL(dbUrl) : null;
if (!url || !/_test$/.test(url.pathname) || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
  throw new Error(
    'Integration test guard refused to run: DATABASE_URL must be a local *_test database',
  );
}

export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
