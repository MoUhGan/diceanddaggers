import { randomUUID } from 'node:crypto';
import { confirmEmail } from './fixtures/confirm-email';
import { expect, test, type Page } from '@playwright/test';

/** T1.10 — own table profile via game-api `GET/PATCH /api/me`, in a real browser. */
async function register(page: Page, name: string) {
  const email = `tp-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);
}

const card = (page: Page) => page.getByRole('region', { name: 'Table profile' });

test('edit display name and preferences; changes persist across reloads', async ({ page }) => {
  const name = `Player ${randomUUID().slice(0, 8)}`;
  await register(page, name);
  await page.goto('/profile');
  const c = card(page);
  await expect(c.getByLabel('Display name')).toHaveValue(name);
  await expect(c.getByLabel('Animate dice rolls')).toBeChecked();

  await c.getByLabel('Display name').fill('  The   Dungeon Master ');
  await c.getByLabel('Theme').selectOption('dark');
  await c.getByLabel('Animate dice rolls').uncheck();
  await c.getByRole('button', { name: 'Save table profile' }).click();
  await expect(c.getByRole('status')).toHaveText('Saved.');
  await expect(c.getByLabel('Display name')).toHaveValue('The Dungeon Master'); // normalized

  await page.reload();
  await expect(card(page).getByLabel('Display name')).toHaveValue('The Dungeon Master');
  await expect(card(page).getByLabel('Theme')).toHaveValue('dark');
  await expect(card(page).getByLabel('Animate dice rolls')).not.toBeChecked();
});

test('invalid name is refused with a readable message', async ({ page }) => {
  await register(page, `Player ${randomUUID().slice(0, 8)}`);
  await page.goto('/profile');
  const c = card(page);
  await expect(c.getByLabel('Display name')).not.toHaveValue('');
  await c.getByLabel('Display name').fill('    ');
  await c.getByRole('button', { name: 'Save table profile' }).click();
  await expect(c.locator('p.alert')).toHaveText('Display name cannot be empty.');
});

test('a save from a stale tab is refused and reloads the latest version', async ({
  page,
  context,
}) => {
  await register(page, `Player ${randomUUID().slice(0, 8)}`);
  await page.goto('/profile');
  const other = await context.newPage();
  await other.goto('/profile');
  await expect(card(other).getByLabel('Display name')).not.toHaveValue('');

  await card(page).getByLabel('Display name').fill('Saved First');
  await card(page).getByRole('button', { name: 'Save table profile' }).click();
  await expect(card(page).getByRole('status')).toHaveText('Saved.');

  await card(other).getByLabel('Display name').fill('Stale Overwrite');
  await card(other).getByRole('button', { name: 'Save table profile' }).click();
  await expect(card(other).locator('p.alert')).toContainText('changed somewhere else');
  await expect(card(other).getByLabel('Display name')).toHaveValue('Saved First');
});
