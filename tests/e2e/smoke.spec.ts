import { expect, test } from '@playwright/test';

/**
 * Phase 0 browser smoke tests (T0.29, TEST_PLAN T0-06/T0-07; closes the browser part
 * of T0.11). Real browser, real built apps, real local services.
 */

test('home page renders and the browser reaches the game API through CORS', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  // The front door since the home screen redesign (owner request 2026-11-22).
  await expect(page).toHaveTitle('Dice & Daggers');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' }),
  ).toBeVisible();
  await expect(page.getByTestId('api-status')).toHaveText('Connected');
  expect(consoleErrors).toEqual([]);
});

test('shows a friendly status (not raw errors) when the game API is unreachable', async ({
  page,
}) => {
  await page.route('http://localhost:4000/**', (route) => route.abort('connectionrefused'));
  await page.goto('/');
  const status = page.getByTestId('api-status');
  await expect(status).toHaveText(/Unreachable/);
  await expect(page.locator('body')).not.toContainText(/ECONNREFUSED|TypeError|stack/i);
});

test('"Check again" recovers once the API is reachable', async ({ page }) => {
  await page.route('http://localhost:4000/**', (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await expect(page.getByTestId('api-status')).toHaveText(/Unreachable/);
  await page.unroute('http://localhost:4000/**');
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByTestId('api-status')).toHaveText('Connected');
});

test('pages carry the baseline security headers', async ({ page }) => {
  const response = await page.goto('/');
  const h = response?.headers() ?? {};
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(h['x-powered-by']).toBeUndefined();
});

test('the page never exposes server-only configuration to the browser', async ({ page }) => {
  await page.goto('/');
  const html = await page.content();
  for (const name of [
    'DATABASE_URL',
    'BETTER_AUTH_SECRET',
    'S3_SECRET_ACCESS_KEY',
    'postgres://',
  ]) {
    expect(html).not.toContain(name);
  }
});
