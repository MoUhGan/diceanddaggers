import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { latestLinkFor } from './mailpit';

/**
 * T1.04 / T1.05 — account pages in a real browser against the test environment, with
 * real emails from Mailpit.
 */
function account() {
  return {
    name: `Player ${randomUUID().slice(0, 8)}`,
    email: `ui-${randomUUID()}@example.test`,
    password: `Pw-${randomUUID()}`,
  };
}

async function register(page: Page, a: ReturnType<typeof account>) {
  await page.goto('/register');
  await page.getByLabel('Display name').fill(a.name);
  await page.getByLabel('Email').fill(a.email);
  await page.getByLabel('Password', { exact: true }).fill(a.password);
  await page.getByLabel('Confirm password').fill(a.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('register → profile (unconfirmed) → email link → confirmed', async ({ page }) => {
  const a = account();
  await register(page, a);
  await page.goto('/profile');
  await expect(page.getByTestId('profile-name')).toHaveText(a.name);
  await expect(page.getByTestId('email-status')).toHaveText('(not confirmed)');

  const link = await latestLinkFor(a.email, 'Confirm your Dice & Daggers email');
  await page.goto(link);
  await expect(page.getByTestId('email-verified')).toBeVisible();
  await page.goto('/profile');
  await expect(page.getByTestId('email-status')).toHaveText('(confirmed)');
});

test('protected profile: signed-out visitors are sent to sign in and back', async ({ page }) => {
  const a = account();
  await register(page, a);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login\?next=%2Fprofile$/);
  await expect(page.getByTestId('profile-name')).toHaveCount(0); // nothing private rendered

  await signIn(page, a.email, a.password);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByTestId('profile-name')).toHaveText(a.name);
});

test('wrong password shows one generic message', async ({ page }) => {
  const a = account();
  await register(page, a);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, a.email, 'not-the-right-password');
  await expect(page.locator('p.alert')).toHaveText('Email or password is incorrect.');
  await signIn(page, `nobody-${randomUUID()}@example.test`, 'whatever-password');
  await expect(page.locator('p.alert')).toHaveText('Email or password is incorrect.');
});

test('a crafted ?next= cannot send the user to another site after login', async ({ page }) => {
  const a = account();
  await register(page, a);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto('/login?next=%2F%2Fevil.example%2Fsteal');
  await signIn(page, a.email, a.password);
  // The unsafe target is dropped: the user lands on the home screen, never off-site.
  await expect(page).toHaveURL('http://localhost:3000/');
});

test('forgot password → email → reset page → sign in with the new password', async ({ page }) => {
  const a = account();
  await register(page, a);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();

  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(a.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('If an account uses that address');

  const link = await latestLinkFor(a.email, 'Reset your Dice & Daggers password');
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  const newPassword = `New-${randomUUID()}`;
  await page.getByLabel('New password', { exact: true }).fill(newPassword);
  await page.getByLabel('Confirm new password').fill(newPassword);
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByRole('status')).toContainText('Your password has been changed');

  await page.goto('/login');
  await signIn(page, a.email, a.password);
  await expect(page.locator('p.alert')).toHaveText('Email or password is incorrect.');
  await signIn(page, a.email, newPassword);
  await expect(page).toHaveURL(/:\d+\/$/);
});

test('forgot password gives the same answer for an unknown address', async ({ page }) => {
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(`ghost-${randomUUID()}@example.test`);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('If an account uses that address');
});

test('an invalid reset link explains itself and offers a new one', async ({ page }) => {
  await page.goto('/reset-password?error=INVALID_TOKEN');
  await expect(page.locator('p.alert')).toHaveText('This reset link is invalid or has expired.');
  await expect(page.getByRole('link', { name: 'Request a new link' })).toBeVisible();
});
