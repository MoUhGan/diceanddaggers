import { openMapFold, openSceneSwitcher } from './fixtures/table';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.35 — map objects and layers in two real browsers. A blank 8 × 6-square scene.
 * DM-only objects never reach the player's page; public ones follow the DM live; a locked
 * tokens layer refuses the player's move with a readable message.
 */

async function register(page: Page, name: string) {
  const email = `ly-${randomUUID()}@example.test`;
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

const objectRow = (page: Page, text: string) =>
  page.getByTestId('object-list').locator('li', { hasText: text });
const tokenRow = (page: Page, label: string) =>
  page
    .getByTestId('token-list')
    .locator('li', { has: page.getByRole('button', { name: label, exact: true }) });

test('DM-only objects never reach players; public objects and layer locks behave live', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  const sceneName = `Ruins ${suffix}`;
  const secretArea = `Ambush site ${suffix}`;
  const secretNote = `Trapdoor under the altar ${suffix}`;

  await register(dm, 'Layer DM');
  const campaignId = await createCampaign(dm, `Layers ${suffix}`);

  // A blank-grid scene (400 × 300 px, 50 px squares), put in play, with the player's token.
  await dm.goto(`/campaigns/${campaignId}/scenes`);
  if (!(await dm.getByLabel('Scene name').isVisible())) {
    await dm.getByRole('button', { name: 'New scene' }).first().click();
  }
  await dm.getByLabel('Scene name').fill(sceneName);
  await dm.getByLabel('Width (px)').fill('400');
  await dm.getByLabel('Height (px)').fill('300');
  await dm.getByRole('button', { name: 'Create scene' }).click();
  await expect(dm.getByRole('link', { name: `Open map view of ${sceneName}` })).toBeVisible();

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const errors: string[] = [];
  player.on('pageerror', (e) => errors.push(e.message));
  const playerEmail = await register(player, 'Layer Player');
  await withTestDb(async (c) => {
    const profileId = await profileIdForEmail(c, playerEmail);
    await seedMember(c, campaignId, profileId, 'player');
    const actor = await c.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Ivy (PC)', 'draft') RETURNING id`,
      [campaignId, profileId],
    );
    await c.query(
      `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
       SELECT $1, s.id, l.id, $2, 'Ivy', 1.5, 1.5 FROM scenes s JOIN scene_layers l ON l.scene_id = s.id AND l.layer_key = 'tokens'
        WHERE s.campaign_id = $1`,
      [campaignId, actor.rows[0]?.id],
    );
  });
  // The player has a ready, chosen character (T2.15 play gate).
  await withTestDb(async (c) =>
    makePlayable(c, campaignId, await profileIdForEmail(c, playerEmail)),
  );

  await dm.goto(`/campaigns/${campaignId}/play`);
  await openSceneSwitcher(dm);
  await dm.getByTestId('scene-choice').selectOption({ label: sceneName });
  await dm.getByRole('button', { name: 'Put in play' }).click();
  await expect(dm.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');

  // DM places a public marker and two DM-only objects.
  const add = async (kind: string, text: string, dmOnly: boolean) => {
    await openMapFold(dm, 'Add a pin, shape or note');
    await dm.getByLabel('What to add').selectOption({ label: kind });
    await dm.getByLabel(kind === 'Note' ? 'Note text' : 'Map label').fill(text);
    const box = dm.getByLabel('DM only (players never receive it)');
    if (dmOnly) await box.check();
    else await box.uncheck();
    await dm.getByRole('button', { name: 'Add to map' }).click();
    await expect(objectRow(dm, text)).toHaveCount(1);
    await openMapFold(dm, 'Pins, shapes and notes');
    await expect(objectRow(dm, text)).toBeVisible();
  };
  await add('Marker', 'Old well', false);
  await add('Area', secretArea, true);
  await add('Note', secretNote, true);
  await expect(objectRow(dm, secretArea)).toContainText('DM only');

  // The player sees only the well, and the secrets are nowhere in the page.
  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(player.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');
  await player.getByRole('tab', { name: 'Map' }).click(); // tokens, pins and notes
  await expect(objectRow(player, 'Old well')).toContainText('square 4, 3');
  await expect(player.getByTestId('object-list').locator('li')).toHaveCount(1);
  for (const secret of [secretArea, secretNote]) {
    expect(await player.content()).not.toContain(secret);
  }
  await expect(player.getByLabel('What to add')).toHaveCount(0);
  await expect(player.getByTestId('layer-locks')).toHaveCount(0);

  // DM moves the well one square right: the player follows live.
  await objectRow(dm, 'Old well').getByRole('button').click();
  await dm.getByRole('button', { name: 'Move right' }).click();
  await expect(objectRow(player, 'Old well')).toContainText('square 5, 3');

  // DM hides it (DM layer) → gone for the player; shows it again → back.
  await dm.getByLabel('DM only (on the DM layer)').click();
  await expect(dm.getByLabel('DM only (on the DM layer)')).toBeChecked();
  await expect(objectRow(player, 'Old well')).toHaveCount(0);
  await dm.getByLabel('DM only (on the DM layer)').click();
  await expect(dm.getByLabel('DM only (on the DM layer)')).not.toBeChecked();
  await expect(objectRow(player, 'Old well')).toContainText('square 5, 3');

  // DM locks the tokens layer → the player's move is refused with a readable message.
  await openMapFold(dm, 'Layers');
  await dm.getByLabel('Tokens locked').click();
  await expect(dm.getByLabel('Tokens locked')).toBeChecked();
  await tokenRow(player, 'Ivy').getByRole('button').click();
  await player.locator('.map-canvas-host').focus();
  await player.keyboard.press('ArrowRight');
  await expect(player.getByTestId('table-notice')).toContainText('locked');
  await expect(tokenRow(player, 'Ivy')).toContainText('square 1, 1');
  await dm.getByLabel('Tokens locked').click();
  await expect(dm.getByLabel('Tokens locked')).not.toBeChecked();
  await player.locator('.map-canvas-host').focus();
  await player.keyboard.press('ArrowRight');
  await expect(tokenRow(dm, 'Ivy')).toContainText('square 2, 1');

  // Saved, not just broadcast.
  await player.reload();
  await expect(objectRow(player, 'Old well')).toContainText('square 5, 3');
  expect(await player.content()).not.toContain(secretNote);
  expect(errors).toEqual([]);
  await ctx.close();
});
