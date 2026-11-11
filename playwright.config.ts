import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig, devices } from '@playwright/test';

// Browser E2E tests. `pnpm test:e2e` builds both apps, then this config starts the BUILT
// web app and game-api against the DISPOSABLE TEST environment (vtt_test +
// vtt-local-test) — never the developer's dev data, because E2E creates real accounts.
// Never pointed at Railway.
const isCI = Boolean(process.env.CI);

const testEnvFile = 'apps/game-api/.env.test.local';
if (!existsSync(testEnvFile)) {
  throw new Error(`Missing ${testEnvFile}. Run \`pnpm services:bootstrap\` first.`);
}
const testEnv = parseEnv(readFileSync(testEnvFile, 'utf8'));
const dbName = new URL(testEnv.DATABASE_URL ?? 'postgres://x/none').pathname;
if (!dbName.endsWith('_test') || !testEnv.S3_BUCKET?.endsWith('-test')) {
  throw new Error('E2E guard: the test env file must point at a *_test database and *-test bucket');
}
// A throwaway game-access key pair for this run: private key to web, public JWKS to game-api.
const e2eKey = generateKeyPairSync('ed25519');
const e2eJwk = e2eKey.publicKey.export({ format: 'jwk' });
const e2eKid = 'e2e-run';
const e2eJwks = JSON.stringify({ keys: [{ ...e2eJwk, kid: e2eKid, alg: 'EdDSA', use: 'sig' }] });
const e2ePrivatePem = e2eKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const toStrings = (o: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => e[1] !== undefined));

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  forbidOnly: isCI,
  retries: 0, // a flaky test is a failure, not a pass (TEST_PLAN.md §6)
  workers: 1,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm --filter @vtt/game-api start',
      url: 'http://127.0.0.1:4000/health/live',
      // Never reuse a running dev server: it would be connected to dev data.
      reuseExistingServer: false,
      timeout: 60_000,
      // Explicit variables take precedence over the dev .env.local file.
      env: toStrings({
        ...testEnv,
        NODE_ENV: 'test',
        WEB_ORIGIN: 'http://localhost:3000',
        GAME_ACCESS_JWT_PUBLIC_KEYS: e2eJwks,
        GAME_ACCESS_JWT_ISSUER: 'http://localhost:3000',
        GAME_ACCESS_JWT_AUDIENCE: 'dnd-vtt-game-api',
      }),
    },
    {
      command: 'pnpm --filter @vtt/web start',
      url: 'http://localhost:3000',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: testEnv.DATABASE_URL ?? '',
        BETTER_AUTH_SECRET: randomBytes(32).toString('hex'), // throwaway per run
        BETTER_AUTH_URL: 'http://localhost:3000',
        NEXT_PUBLIC_GAME_API_URL: 'http://localhost:4000',
        // Many sign-ups from one IP in seconds; only accepted for a *_test database.
        AUTH_RATE_LIMIT: 'off',
        GAME_ACCESS_JWT_PRIVATE_KEY: e2ePrivatePem,
        GAME_ACCESS_JWT_KID: e2eKid,
        GAME_ACCESS_JWT_ISSUER: 'http://localhost:3000',
        GAME_ACCESS_JWT_AUDIENCE: 'dnd-vtt-game-api',
      },
    },
  ],
});
