import { openMapFold, openSceneSwitcher } from './fixtures/table';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';
import { solidPng } from './fixtures/png';

/**
 * T2.34 — tokens in two real browsers. Scene: 400×300 px, 50 px cells (8 × 6 squares).
 * The DM places "Sir Clumsy" (assigned to the player's character) and a "Goblin"; the
 * player moves only their own token, by keyboard and by mouse drag, and the DM sees it.
 */

async function register(page: Page, name: string) {
  const email = `tk-${randomUUID()}@example.test`;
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

const row = (page: Page, label: string) =>
  page
    .getByTestId('token-list')
    .locator('li', { has: page.getByRole('button', { name: label, exact: true }) });

/** Page coordinates of a grid point (grid units), from the camera the board reports. */
async function pagePointOfGrid(page: Page, gx: number, gy: number) {
  const board = page.getByTestId('map-board');
  const zoom = Number(await board.getAttribute('data-zoom'));
  const cx = Number(await board.getAttribute('data-center-x'));
  const cy = Number(await board.getAttribute('data-center-y'));
  const box = await page.locator('.map-canvas-host').boundingBox();
  if (!box) throw new Error('no canvas');
  return {
    x: box.x + box.width / 2 + (gx * 50 - cx) * zoom,
    y: box.y + box.height / 2 + (gy * 50 - cy) * zoom,
  };
}

test('DM places and assigns tokens; the player moves only their own; hide, lock and reload behave', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000); // a long two-browser journey
  const suffix = randomUUID().slice(0, 6);
  const sceneName = `Crossroads ${suffix}`;

  // --- DM: campaign, scene in play ---------------------------------------------------
  await register(dm, 'Token DM');
  const campaignId = await createCampaign(dm, `Tokens ${suffix}`);
  await dm.goto(`/campaigns/${campaignId}/scenes`);
  if (!(await dm.getByLabel('Scene name').isVisible())) {
    await dm.getByRole('button', { name: 'New scene' }).first().click();
  }
  await dm.getByLabel('Scene name').fill(sceneName);
  await dm.getByLabel(/Map image/).setInputFiles({
    name: 'map.png',
    mimeType: 'image/png',
    buffer: solidPng(400, 300, [60, 120, 60]),
  });
  await dm.getByRole('button', { name: 'Create scene' }).click();
  await expect(dm.getByRole('link', { name: `Open map view of ${sceneName}` })).toBeVisible();

  // --- Player joins; their character exists (character creation arrives in 2C) --------
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const errors: string[] = [];
  player.on('pageerror', (e) => errors.push(e.message));
  dm.on('pageerror', (e) => errors.push(e.message));
  const playerEmail = await register(player, 'Token Player');
  await withTestDb(async (c) => {
    const profileId = await profileIdForEmail(c, playerEmail);
    await seedMember(c, campaignId, profileId, 'player');
    await c.query(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Clumsy (PC)', 'draft')`,
      [campaignId, profileId],
    );
  });
  // The player has a ready, chosen character (T2.15 play gate).
  await withTestDb(async (c) =>
    makePlayable(c, campaignId, await profileIdForEmail(c, playerEmail)),
  );

  await dm.goto(`/campaigns/${campaignId}/play`);
  await expect(dm.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await openSceneSwitcher(dm);
  await dm.getByTestId('scene-choice').selectOption({ label: sceneName });
  await dm.getByRole('button', { name: 'Put in play' }).click();
  await expect(dm.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');

  // --- DM places two tokens. New tokens start on the enemy side (square 5, 3 on this map)
  // and take the nearest free square, so each is moved off the spot before the next one.
  await openMapFold(dm, 'Add a token');
  const place = async (name: string) => {
    await dm.getByLabel('New token name').fill(name);
    await dm.getByRole('button', { name: 'Add token' }).click();
    await expect(row(dm, name)).toContainText('square 5, 3');
  };
  // By keyboard (the DM controls every token).
  const nudge = async (name: string, keys: string[], square: string) => {
    await row(dm, name).getByRole('button').click();
    await dm.locator('.map-canvas-host').focus();
    for (const key of keys) {
      await dm.keyboard.press(key);
      await expect(dm.getByTestId('table-notice')).toHaveCount(0);
    }
    await expect(row(dm, name)).toContainText(square);
  };
  await place('Sir Clumsy');
  await nudge('Sir Clumsy', ['ArrowLeft'], 'square 4, 3');
  await place('Goblin');
  await nudge(
    'Goblin',
    ['ArrowRight', 'ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowUp'],
    'square 7, 0',
  );
  // Assign Sir Clumsy to the player's character.
  await row(dm, 'Sir Clumsy').getByRole('button').click();
  await dm.getByTestId('token-actor').selectOption({ label: 'Clumsy (PC) — Token Player' });
  await expect(dm.getByTestId('token-actor')).toHaveValue(/[0-9a-f-]{36}/);

  // --- Player: sees both, owns one -----------------------------------------------------
  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(player.getByTestId('live-scene-name')).toHaveText(sceneName);
  await expect(player.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');
  await player.getByRole('tab', { name: 'Map' }).click();
  await expect(row(player, 'Sir Clumsy')).toContainText('yours');
  await expect(row(player, 'Goblin')).not.toContainText('yours');
  await expect(player.getByTestId('scene-choice')).toHaveCount(0);
  await expect(player.getByLabel('New token name')).toHaveCount(0);

  // Keyboard: two squares right → the DM sees square 6, 3.
  await row(player, 'Sir Clumsy').getByRole('button').click();
  await player.locator('.map-canvas-host').focus();
  await player.keyboard.press('ArrowRight');
  await expect(row(player, 'Sir Clumsy')).toContainText('square 5, 3');
  await player.keyboard.press('ArrowRight');
  await expect(row(dm, 'Sir Clumsy')).toContainText('square 6, 3');

  // Mouse drag from square 6,3 to square 2,1 → the DM sees it.
  const from = await pagePointOfGrid(player, 6.5, 3.5);
  const to = await pagePointOfGrid(player, 2.5, 1.5);
  await player.mouse.move(from.x, from.y);
  await player.mouse.down();
  await player.mouse.move(to.x, to.y, { steps: 12 });
  await player.mouse.up();
  await expect(row(player, 'Sir Clumsy')).toContainText('square 2, 1');
  await expect(row(dm, 'Sir Clumsy')).toContainText('square 2, 1');

  // The Goblin is not theirs: no move controls, and dragging it does nothing.
  await row(player, 'Goblin').getByRole('button').click();
  await expect(player.getByTestId('token-panel')).toContainText('not yours to move');
  const g = await pagePointOfGrid(player, 7.5, 0.5);
  const g2 = await pagePointOfGrid(player, 4.5, 4.5);
  await player.mouse.move(g.x, g.y);
  await player.mouse.down();
  await player.mouse.move(g2.x, g2.y, { steps: 8 });
  await player.mouse.up();
  await expect(row(dm, 'Goblin')).toContainText('square 7, 0');

  // --- DM hides the Goblin → gone for the player; reveal → back -----------------------
  await row(dm, 'Goblin').getByRole('button').click();
  // Server-confirmed controls: click, then wait for the confirmed state.
  await dm.getByLabel('Hidden from players').click();
  await expect(dm.getByLabel('Hidden from players')).toBeChecked();
  await expect(row(dm, 'Goblin')).toContainText('hidden');
  await expect(row(player, 'Goblin')).toHaveCount(0);
  expect(await player.content()).not.toContain('Goblin');
  await dm.getByLabel('Hidden from players').click();
  await expect(dm.getByLabel('Hidden from players')).not.toBeChecked();
  await expect(row(player, 'Goblin')).toContainText('square 7, 0');

  // --- DM locks Sir Clumsy → no longer the player's to move ---------------------------
  await row(dm, 'Sir Clumsy').getByRole('button').click();
  await dm.getByLabel('Locked (players cannot move it)').click();
  await expect(dm.getByLabel('Locked (players cannot move it)')).toBeChecked();
  await expect(row(player, 'Sir Clumsy')).not.toContainText('yours');

  // --- Positions are saved, not just broadcast ----------------------------------------
  await player.reload();
  await expect(row(player, 'Sir Clumsy')).toContainText('square 2, 1');
  await expect(row(player, 'Goblin')).toContainText('square 7, 0');

  expect(errors).toEqual([]);
  await ctx.close();
});
