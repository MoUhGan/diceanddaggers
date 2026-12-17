import { openSheetForm } from './fixtures/sheet';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.06 — a character draft survives signing out (even right after typing, before the
 * autosave delay ran) and closing the whole browser; a fresh sign-in shows it unchanged.
 * (API and PostgreSQL restarts are covered by the persistence drill.)
 */

async function register(page: Page, name: string) {
  const email = `cp-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);
  return { email, password };
}

async function signIn(page: Page, email: string, password: string, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('a draft survives sign-out right after typing, and closing the browser', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Persist DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Persist ${suffix}`);

  let ctx = await browser.newContext();
  let player = await ctx.newPage();
  const who = await register(player, `Persist Player ${suffix}`);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, who.email), 'player'),
  );

  await player.goto(`/campaigns/${campaignId}/characters`);
  await player.getByRole('button', { name: 'New character' }).click();
  await player.getByLabel('Character name').fill('Wren');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  const sheetPath = new URL(player.url()).pathname;
  await openSheetForm(player);
  await player.getByLabel('Class or role').fill('Ranger');
  await player.getByLabel('Level').fill('3');
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 10_000,
  });

  // 1. Type, then sign out at once — before the autosave delay has run.
  await openSheetForm(player);
  await player.getByLabel('Backstory & personality').fill('Typed just before signing out.');
  await player.getByRole('button', { name: 'Menu' }).click();
  await player.getByRole('button', { name: 'Sign out' }).click();
  await expect(player).toHaveURL(/\/login/);

  await signIn(player, who.email, who.password, sheetPath);
  await expect(player).toHaveURL(new RegExp(`${sheetPath}$`));
  await openSheetForm(player);
  await expect(player.getByLabel('Class or role')).toHaveValue('Ranger');
  await expect(player.getByLabel('Level')).toHaveValue('3');
  await expect(player.getByLabel('Backstory & personality')).toHaveValue(
    'Typed just before signing out.',
  );

  // 2. Edit, wait for "saved", then close the whole browser (context: cookies and all).
  await player.getByLabel('Armor Class').fill('15');
  await openSheetForm(player);
  await player.getByLabel('Appearance').fill('Green cloak');
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 10_000,
  });
  await ctx.close();

  ctx = await browser.newContext();
  player = await ctx.newPage();
  await player.goto(sheetPath);
  await expect(player).toHaveURL(/\/login/); // a fresh browser is signed out
  await signIn(player, who.email, who.password, sheetPath);
  await expect(player).toHaveURL(new RegExp(`${sheetPath}$`));
  await openSheetForm(player);
  await expect(player.getByLabel('Armor Class')).toHaveValue('15');
  await expect(player.getByLabel('Appearance')).toHaveValue('Green cloak');
  await expect(player.getByLabel('Backstory & personality')).toHaveValue(
    'Typed just before signing out.',
  );
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await ctx.close();
});
