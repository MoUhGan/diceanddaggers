import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.03 — character first, game second. A new player is pointed at creating a character
 * (not the map), creates one, lands on its page as a Draft with the readiness checklist,
 * and finds it again after a reload. The DM sees it in full; a spectator sees only the
 * summary — no status, class or sheet — even when opening its URL directly.
 */

async function register(page: Page, name: string) {
  const email = `ch-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  return email;
}

test('new player creates a character; DM sees it in full, a spectator only the summary', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Char DM ${suffix}`);
  await dm.goto('/campaigns/new');
  await dm.getByLabel('Campaign name').fill(`Characters ${suffix}`);
  await dm.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(dm).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = dm.url().split('/').pop() ?? '';

  const playerCtx = await browser.newContext();
  const player = await playerCtx.newPage();
  const playerName = `Char Player ${suffix}`;
  const playerEmail = await register(player, playerName);
  const specCtx = await browser.newContext();
  const spectator = await specCtx.newPage();
  const spectatorEmail = await register(spectator, `Char Spectator ${suffix}`);
  await withTestDb(async (c) => {
    await seedMember(c, campaignId, await profileIdForEmail(c, playerEmail), 'player');
    await seedMember(c, campaignId, await profileIdForEmail(c, spectatorEmail), 'spectator');
  });
  const errors: string[] = [];
  for (const p of [dm, player, spectator]) p.on('pageerror', (e) => errors.push(e.message));

  // The player is pointed at their character, not the map.
  await player.goto(`/campaigns/${campaignId}`);
  const card = player.getByTestId('your-character');
  await expect(card).toContainText('You need a character before you can join the game.');
  await card.getByRole('link', { name: 'Create a new character' }).click();
  await expect(player).toHaveURL(new RegExp(`/campaigns/${campaignId}/characters$`));
  await expect(player.getByTestId('no-characters')).toBeVisible();

  await player.getByRole('button', { name: '✚ New character' }).click();
  await player.getByLabel('Character name').fill('Wren');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  const sheetUrl = player.url();
  await expect(player.getByTestId('character-name')).toHaveText('Wren');
  await expect(player.getByTestId('character-status')).toHaveText('Draft');
  await expect(player.getByTestId('missing-fields')).toContainText('Class or role');
  await expect(player.getByTestId('missing-fields')).toContainText('Armor Class');

  // Saved on the server: still there after a reload, and on the campaign home.
  await player.reload();
  await expect(player.getByTestId('character-name')).toHaveText('Wren');
  await player.goto(`/campaigns/${campaignId}`);
  await expect(card).toContainText('Wren');
  await expect(card).toContainText('Draft');
  await expect(card.getByRole('link', { name: 'Continue character' })).toHaveAttribute(
    'href',
    new URL(sheetUrl).pathname,
  );

  // The DM sees the player's character in full.
  await dm.goto(`/campaigns/${campaignId}/characters`);
  await expect(dm.getByTestId('party-characters')).toContainText('Wren');
  await expect(dm.getByTestId('party-characters')).toContainText(playerName);
  await expect(dm.getByTestId('party-characters')).toContainText('Draft');
  await dm.getByRole('link', { name: 'Wren' }).click();
  await expect(dm.getByTestId('character-sheet')).toBeVisible();
  await expect(dm.getByTestId('character-status')).toHaveText('Draft');

  // A spectator: no create form, only the summary — even at the sheet's own URL.
  await spectator.goto(`/campaigns/${campaignId}/characters`);
  await expect(spectator.getByTestId('party-characters')).toContainText('Wren');
  await expect(spectator.getByTestId('party-characters')).not.toContainText('Draft');
  await expect(spectator.getByLabel('Character name')).toHaveCount(0);
  await spectator.goto(sheetUrl);
  await expect(spectator.getByTestId('character-summary')).toContainText('Wren');
  await expect(spectator.getByTestId('character-sheet')).toHaveCount(0);
  expect(await spectator.content()).not.toContain('Draft');

  expect(errors).toEqual([]);
  await playerCtx.close();
  await specCtx.close();
});
