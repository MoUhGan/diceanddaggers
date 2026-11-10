import { defineConfig, devices } from '@playwright/test';

// Browser E2E smoke tests (T0.29). `pnpm test:e2e` builds both apps first, then this
// config starts the BUILT web app and game-api. Locally the API uses the dev env file
// (apps/game-api/.env.local -> local PostgreSQL + SeaweedFS); in CI the job provides
// the same variables. Never pointed at Railway.
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests/e2e',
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
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @vtt/web start',
      url: 'http://localhost:3000',
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
  ],
});
