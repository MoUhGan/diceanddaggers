import { openSceneSwitcher } from './fixtures/table';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';
import { solidPng } from './fixtures/png';

/**
 * T2.32 — two real browsers: the DM switches the scene in play over the socket and the
 * player's table follows live, without reloading. The player never sees the prepared
 * scene's name before it is put in play, and has no scene controls.
 */

async function register(page: Page, name: string) {
  const email = `lt-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);
  return email;
}

async function addScene(
  page: Page,
  campaignId: string,
  name: string,
  rgb: [number, number, number],
) {
  await page.goto(`/campaigns/${campaignId}/scenes`);
  if (!(await page.getByLabel('Scene name').isVisible())) {
    await page.getByRole('button', { name: 'New scene' }).first().click();
  }
  await page.getByLabel('Scene name').fill(name);
  await page
    .getByLabel(/Map image/)
    .setInputFiles({ name: 'map.png', mimeType: 'image/png', buffer: solidPng(400, 300, rgb) });
  await page.getByRole('button', { name: 'Create scene' }).click();
  await expect(page.getByRole('link', { name: `Open map view of ${name}` })).toBeVisible();
}

test('DM puts scenes in play; the player table follows live and never sees prepared scenes', async ({
  page: dm,
  browser,
}) => {
  const suffix = randomUUID().slice(0, 6);
  const red = `Red Room ${suffix}`;
  const blue = `Secret Blue Hall ${suffix}`;

  await register(dm, 'Table DM');
  const campaignId = await createCampaign(dm, `Table ${suffix}`);
  await addScene(dm, campaignId, red, [200, 30, 30]);
  await addScene(dm, campaignId, blue, [30, 30, 200]);

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const errors: string[] = [];
  player.on('pageerror', (e) => errors.push(e.message));
  const playerEmail = await register(player, 'Table Player');
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, playerEmail), 'player'),
  );
  // The player has a ready, chosen character (T2.15 play gate).
  await withTestDb(async (c) =>
    makePlayable(c, campaignId, await profileIdForEmail(c, playerEmail)),
  );

  // Nothing in play yet.
  await player.goto(`/campaigns/${campaignId}`);
  await player.getByRole('link', { name: 'Join the table' }).click();
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(player.getByTestId('live-empty')).toContainText('Waiting for the DM');
  await expect(player.getByTestId('scene-choice')).toHaveCount(0);

  await dm.goto(`/campaigns/${campaignId}/play`);
  await expect(dm.getByTestId('live-status')).toHaveAttribute('data-status', 'live');

  // DM puts the red room in play → the player's table switches without a reload.
  await openSceneSwitcher(dm);
  await dm.getByTestId('scene-choice').selectOption({ label: red });
  await dm.getByRole('button', { name: 'Put in play' }).click();
  await expect(dm.getByTestId('live-scene-name')).toHaveText(red);
  await expect(player.getByTestId('live-scene-name')).toHaveText(red);
  await expect(player.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');
  expect(await player.content()).not.toContain(blue); // prepared scene stays secret

  // Switch to the blue hall.
  await openSceneSwitcher(dm);
  await dm.getByTestId('scene-choice').selectOption({ label: blue });
  await dm.getByRole('button', { name: 'Put in play' }).click();
  await expect(player.getByTestId('live-scene-name')).toHaveText(blue);

  // A reload (or a later visit) shows the same scene: it is saved, not just broadcast.
  await player.reload();
  await expect(player.getByTestId('live-scene-name')).toHaveText(blue);

  // Clear the table.
  await dm.getByRole('button', { name: 'Clear the table' }).click();
  await expect(player.getByTestId('live-empty')).toContainText('Waiting for the DM');
  await expect(player.getByTestId('map-board')).toHaveCount(0);

  expect(errors).toEqual([]);
  await ctx.close();
});
