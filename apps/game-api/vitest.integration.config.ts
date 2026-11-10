import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Integration tests run ONLY against the disposable local test environment
// (vtt_test database + vtt-local-test bucket). The values come from the git-ignored
// .env.test.local written by scripts/local/bootstrap.ps1; dev data is never used.
const envFile = fileURLToPath(new URL('./.env.test.local', import.meta.url));
if (!existsSync(envFile)) {
  throw new Error(
    'Missing apps/game-api/.env.test.local. Run `pnpm services:bootstrap` to create the local test environment.',
  );
}
process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    setupFiles: ['src/test-integration-guard.ts'],
    // One shared database/bucket: run files sequentially.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
