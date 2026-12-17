import { openSceneSwitcher } from './fixtures/table';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.17 — a ready player places their own character on the scene in play. The DM sees it
 * appear live; the player can move it; after a reload the button stays gone (no second
 * token); and the database holds exactly one token for that character.
 */

async function register(page: Page, name: string) {
  const email = `po-${randomUUID()}@example.test`;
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
const tokenRow = (page: Page, label: string) =>
  page
    .getByTestId('token-list')
    .locator('li', { has: page.getByRole('button', { name: label, exact: true }) });

test('place my character: one token, seen live by the DM, movable by me, never twice', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  const sceneName = `Glade ${suffix}`;
  await register(dm, `Place DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Place ${suffix}`);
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
  const email = await register(player, `Place Player ${suffix}`);
  const actorId = await withTestDb(async (c) => {
    const pid = await profileIdForEmail(c, email);
    await seedMember(c, campaignId, pid, 'player');
    await c.query(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Rowan', 'ready')`,
      [campaignId, pid],
    );
    return makePlayable(c, campaignId, pid);
  });
  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  await dm.goto(`/campaigns/${campaignId}/play`);
  await openSceneSwitcher(dm);
  await dm.getByTestId('scene-choice').selectOption({ label: sceneName });
  await dm.getByRole('button', { name: 'Put in play' }).click();
  await expect(dm.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');

  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await player.getByRole('button', { name: 'Place Rowan on the map' }).click();
  // The token list is on the Map tab (the table remembers the tab per browser).
  await player.getByRole('tab', { name: 'Map' }).click();
  await expect(tokenRow(player, 'Rowan')).toBeVisible();
  await expect(player.getByTestId('place-mine')).toHaveCount(0);
  await expect(tokenRow(dm, 'Rowan')).toBeVisible(); // live for the DM

  // The player moves it (keyboard).
  await tokenRow(player, 'Rowan').getByRole('button').click();
  const before = await tokenRow(player, 'Rowan').textContent();
  await player.locator('.map-canvas-host').focus();
  await player.keyboard.press('ArrowRight');
  await expect(tokenRow(dm, 'Rowan')).not.toHaveText(before ?? '', { timeout: 10_000 });

  // A reload: still placed, no button, exactly one token.
  await player.reload();
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(tokenRow(player, 'Rowan')).toBeVisible();
  await expect(player.getByTestId('place-mine')).toHaveCount(0);
  const count = await withTestDb(async (c) => {
    const r = await c.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM tokens WHERE actor_id = $1`,
      [actorId],
    );
    return Number(r.rows[0]?.n);
  });
  expect(count).toBe(1);

  expect(errors).toEqual([]);
  await ctx.close();
});
