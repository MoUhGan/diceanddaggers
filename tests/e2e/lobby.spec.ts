import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.13 — the lobby. A player is led through each step (create → choose → mark ready) by
 * the lobby's one next action; the DM sees the roster; a spectator sees only who is ready
 * and never anyone's character.
 */

async function register(page: Page, name: string) {
  const email = `lb-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  return email;
}

test('the lobby leads a player to ready; the DM sees the roster; a spectator only who is ready', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Lobby DM ${suffix}`);
  await dm.goto('/campaigns/new');
  await dm.getByLabel('Campaign name').fill(`Lobby ${suffix}`);
  await dm.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(dm).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = dm.url().split('/').pop() ?? '';
  const lobby = `/campaigns/${campaignId}/lobby`;

  const pctx = await browser.newContext();
  const player = await pctx.newPage();
  const playerName = `Lobby Player ${suffix}`;
  const pEmail = await register(player, playerName);
  const sctx = await browser.newContext();
  const spectator = await sctx.newPage();
  const sEmail = await register(spectator, `Lobby Spectator ${suffix}`);
  await withTestDb(async (c) => {
    await seedMember(c, campaignId, await profileIdForEmail(c, pEmail), 'player');
    await seedMember(c, campaignId, await profileIdForEmail(c, sEmail), 'spectator');
  });
  const errors: string[] = [];
  for (const p of [dm, player, spectator]) p.on('pageerror', (e) => errors.push(e.message));

  // The DM reaches the lobby from the campaign navigation.
  await dm.goto(`/campaigns/${campaignId}`);
  await dm
    .getByRole('navigation', { name: 'Campaign' })
    .getByRole('link', { name: 'Lobby' })
    .click();
  await expect(dm).toHaveURL(new RegExp(`${lobby}$`));
  await expect(dm.getByTestId('lobby-you')).toContainText('You run the game');
  const row = dm.getByTestId('readiness-roster').locator('tr', { hasText: playerName });
  await expect(row).toContainText('No character yet');
  await expect(row).toHaveAttribute('data-eligible', 'false');

  // Step 1: no character → create one.
  await player.goto(lobby);
  const you = player.getByTestId('lobby-you');
  await expect(you).toContainText('You need a character before you can join the game.');
  await you.getByRole('link', { name: 'Create your character' }).click();
  await player.getByLabel('Character name').fill('Wren');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}$/);
  const actorId = player.url().split('/').pop() ?? '';

  // Step 2: not chosen → choose it.
  await player.goto(lobby);
  await expect(you).toContainText('Choose which of your characters you will play.');
  await you.getByRole('link', { name: 'Choose a character' }).click();
  await player.getByRole('button', { name: 'Play Wren' }).click();
  await expect(player.locator(`[data-character-id="${actorId}"]`)).toContainText('Playing');

  // Step 3: a draft → finish it (the link opens the sheet).
  await player.goto(lobby);
  await expect(you).toContainText('Finish your character and mark it ready.');
  await expect(you.getByRole('link', { name: 'Continue your character' })).toHaveAttribute(
    'href',
    `/campaigns/${campaignId}/characters/${actorId}`,
  );
  await withTestDb((c) =>
    c.query(`UPDATE actors SET creation_status = 'ready' WHERE id = $1`, [actorId]),
  );

  // Ready.
  await player.reload();
  await expect(you).toHaveAttribute('data-eligible', 'true');
  await expect(player.getByTestId('lobby-you-status')).toHaveText('You are ready to play.');

  await dm.reload();
  await expect(row).toContainText('Wren');
  await expect(row).toContainText('Ready');
  await expect(row).toHaveAttribute('data-eligible', 'true');

  // The spectator: no character needed; sees who is ready, never the character.
  await spectator.goto(lobby);
  await expect(spectator.getByTestId('lobby-you')).toContainText('You are watching this campaign');
  await expect(spectator.getByTestId('party-readiness')).toContainText(`${playerName} — Ready`);
  expect(await spectator.content()).not.toContain('Wren');

  expect(errors).toEqual([]);
  await pctx.close();
  await sctx.close();
});
