import { randomUUID } from 'node:crypto';
import { confirmEmail } from './fixtures/confirm-email';
import { expect, test } from '@playwright/test';

/** T1.09 — the browser obtains a game token in memory and opens an authenticated socket. */
test('signed out → "sign in"; signed in → authenticated live connection; token never stored', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('realtime-status')).toHaveText('Sign in to connect.');

  const email = `rt-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill('Realtime Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);

  await page.goto('/');
  await expect(page.getByTestId('realtime-status')).toHaveText('Connected');

  // The token lives in memory only: no web storage, no script-readable cookie, no URL.
  const leaks = await page.evaluate(() => {
    const jwt = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
    const stores = [localStorage, sessionStorage];
    const values = stores.flatMap((s) => Object.keys(s).map((k) => s.getItem(k) ?? ''));
    return {
      storageEntries: localStorage.length + sessionStorage.length,
      jwtInStorage: values.some((v) => jwt.test(v)),
      jwtInCookies: jwt.test(document.cookie),
      jwtInUrl: jwt.test(location.href),
    };
  });
  expect(leaks).toEqual({
    storageEntries: 0,
    jwtInStorage: false,
    jwtInCookies: false,
    jwtInUrl: false,
  });

  // Signing out from the account page drops the live connection on the next visit.
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page.getByTestId('realtime-status')).toHaveText('Sign in to connect.');
});
