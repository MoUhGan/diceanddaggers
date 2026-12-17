import { randomUUID } from 'node:crypto';
import { confirmEmail } from './fixtures/confirm-email';
import { expect, test } from '@playwright/test';

/**
 * T1.17 — signing out in one tab ends the live connection in another tab within the
 * server's 15-second revalidation (real game-api, real Better Auth, no shortcuts).
 */
test('sign-out elsewhere disconnects an open live connection within ~15 s', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  const email = `rv-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill('Revocation Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);

  await page.goto('/');
  await expect(page.getByTestId('realtime-status')).toHaveText('Connected');

  // Same browser, second tab: sign out there (deletes the shared session).
  const other = await context.newPage();
  await other.goto('/profile');
  await other.getByRole('button', { name: 'Menu' }).click();
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other).toHaveURL(/\/login$/);
  const signedOutAt = Date.now();

  // The first tab is told by the server and stops — no page reload involved.
  await expect(page.getByTestId('realtime-status')).toHaveText('Sign in to connect.', {
    timeout: 20_000,
  });
  expect(Date.now() - signedOutAt).toBeLessThan(20_000);
});
