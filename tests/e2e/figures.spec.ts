import { randomUUID } from 'node:crypto';
import { confirmEmail } from './fixtures/confirm-email';
import { expect, test, type Page } from '@playwright/test';
import {
  makePlayable,
  profileIdForEmail,
  seedCampaign,
  seedMember,
  withTestDb,
} from './fixtures/db';

/**
 * 3D token figures (owner request 2026-12-16), in two browsers: the player gives their own
 * token a hero figure (monster and boss figures are not offered to them), the DM sees it
 * live and the 3D stage draws it, the DM can give it a monster figure (which brings the
 * monster's size), and everything survives a reload.
 */

async function register(page: Page, name: string) {
  const email = `fig-${randomUUID()}@example.test`;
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
/** The token list sits on the Map tab of the table panels. */
async function openMapTab(page: Page) {
  await page.getByRole('tab', { name: 'Map' }).click();
}
const tokenRow = (page: Page, label: string) =>
  page
    .getByTestId('token-list')
    .locator('li', { has: page.getByRole('button', { name: label, exact: true }) });
const figureOf = (actorId: string) =>
  withTestDb(async (c) => {
    const r = await c.query<{ model: string | null; w: string }>(
      `SELECT render_settings->>'modelId' AS model, width_cells::text AS w FROM tokens WHERE actor_id = $1`,
      [actorId],
    );
    return r.rows[0] ? { model: r.rows[0].model, w: Number(r.rows[0].w) } : null;
  });
const positionOf = (actorId: string) =>
  withTestDb(async (c) => {
    const r = await c.query<{ x: string; y: string }>(
      `SELECT position_x::text AS x, position_y::text AS y FROM tokens WHERE actor_id = $1`,
      [actorId],
    );
    return r.rows[0] ? { x: Number(r.rows[0].x), y: Number(r.rows[0].y) } : null;
  });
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

test('3D figures: the player picks a hero, the DM sees it drawn, DM figures bring their size', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  const sceneName = `Hall ${suffix}`;
  const dmEmail = await register(dm, `Figure DM ${suffix}`);
  // New campaigns start from a story now; seed a plain active one (the table is what we test).
  const campaignId = await withTestDb(async (c) =>
    seedCampaign(c, {
      ownerProfileId: await profileIdForEmail(c, dmEmail),
      name: `Figures ${suffix}`,
    }),
  );
  await dm.goto(`/campaigns/${campaignId}/scenes`);
  if (!(await dm.getByLabel('Scene name').isVisible())) {
    await dm.getByRole('button', { name: 'New scene' }).first().click();
  }
  await dm.getByLabel('Scene name').fill(sceneName);
  await dm.getByLabel('Width (px)').fill('500');
  await dm.getByLabel('Height (px)').fill('400');
  await dm.getByRole('button', { name: 'Create scene' }).click();
  await expect(dm.getByRole('link', { name: `Open map view of ${sceneName}` })).toBeVisible();

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Figure Player ${suffix}`);
  const actorId = await withTestDb(async (c) => {
    const pid = await profileIdForEmail(c, email);
    await seedMember(c, campaignId, pid, 'player');
    await c.query(
      // A ranger: their token wears the ranger figure until they choose another.
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status, sheet_data)
       VALUES ($1, $2, 'pc', 'Rowan', 'ready', '{"identity":{"classLabel":"Ranger"}}')`,
      [campaignId, pid],
    );
    return makePlayable(c, campaignId, pid);
  });
  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  // Put the scene in play (the scene switcher is not what this spec is about).
  await withTestDb(async (c) => {
    await c.query(
      `INSERT INTO campaign_state (campaign_id, active_scene_id)
       SELECT campaign_id, id FROM scenes WHERE campaign_id = $1 AND name = $2
       ON CONFLICT (campaign_id) DO UPDATE SET active_scene_id = EXCLUDED.active_scene_id`,
      [campaignId, sceneName],
    );
  });
  await dm.goto(`/campaigns/${campaignId}/play`);
  await expect(dm.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');

  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await player.getByRole('button', { name: 'Place Rowan on the map' }).click();
  await openMapTab(player);
  await expect(tokenRow(player, 'Rowan')).toBeVisible();

  // The player opens their token: hero figures only.
  await tokenRow(player, 'Rowan').getByRole('button').click();
  const pick = player.getByTestId('token-figure');
  await expect(pick).toBeVisible();
  await expect(pick.locator('optgroup')).toHaveCount(1);
  await expect(pick.locator('optgroup')).toHaveAttribute('label', 'Heroes');
  await expect(pick).toHaveValue('hero-ranger'); // their class figure, nothing chosen yet
  await expect.poll(() => figureOf(actorId)).toEqual({ model: null, w: 1 });
  await pick.selectOption({ label: 'Knight' });
  await expect.poll(() => figureOf(actorId)).toEqual({ model: 'hero-knight', w: 1 });

  // The DM sees the figure live, and their 3D stage has drawn it.
  await openMapTab(dm);
  await tokenRow(dm, 'Rowan').getByRole('button').click();
  const dmPick = dm.getByTestId('token-figure');
  await expect(dmPick).toHaveValue('hero-knight', { timeout: 10_000 });
  await expect(dmPick.locator('optgroup')).toHaveCount(3);
  await expect(dm.getByTestId('figure-stats')).toContainText('1 figures', { timeout: 20_000 });
  // The DM's start-spot tools (players have none).
  await dm.getByRole('button', { name: 'Hero start' }).click();
  await expect(dm.getByTestId('start-tool-status')).toContainText('heroes start');
  await dm.getByRole('button', { name: 'Hero start' }).click(); // off again
  await expect(player.getByRole('button', { name: 'Hero start' })).toHaveCount(0);
  await dm.getByTestId('map-board').screenshot({ path: 'test-results/figures-dm-knight.png' });

  // Picking it up like a chess piece: the player drags it with the mouse. Mid-carry, both
  // maps show it lifted (photos for a look by eye); let go, and it lands and is saved there.
  expect(await positionOf(actorId)).toEqual({ x: 2.5, y: 4.5 }); // the hero start
  const from = await pagePointOfGrid(player, 2.5, 4.5);
  const to = await pagePointOfGrid(player, 6.5, 2.5);
  await player.mouse.move(from.x, from.y);
  await player.mouse.down();
  await player.mouse.move(to.x, to.y, { steps: 14 });
  await player.waitForTimeout(400);
  await player.getByTestId('map-board').screenshot({ path: 'test-results/carry-player.png' });
  await dm.getByTestId('map-board').screenshot({ path: 'test-results/carry-dm.png' });
  await player.mouse.up();
  await expect.poll(() => positionOf(actorId)).toEqual({ x: 6.5, y: 2.5 });
  await player.waitForTimeout(700);
  await dm.getByTestId('map-board').screenshot({ path: 'test-results/carry-landed-dm.png' });

  // The DM gives it a large monster figure: the token grows to 2 × 2 with it.
  await dmPick.selectOption({ label: 'Yeti (large)' });
  await expect.poll(() => figureOf(actorId)).toEqual({ model: 'enemy-yeti', w: 2 });
  await expect(player.getByTestId('token-figure')).toHaveValue('enemy-yeti', { timeout: 10_000 });

  // Back to the knight (the player may switch to a hero), then a reload keeps it.
  await player.getByTestId('token-figure').selectOption({ label: 'Knight' });
  await expect.poll(() => figureOf(actorId)).toMatchObject({ model: 'hero-knight' });
  await dm.reload();
  await expect(dm.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');
  await openMapTab(dm);
  await tokenRow(dm, 'Rowan').getByRole('button').click();
  await expect(dm.getByTestId('token-figure')).toHaveValue('hero-knight');
  await expect(dm.getByTestId('figure-stats')).toContainText('1 figures', { timeout: 20_000 });

  expect(errors).toEqual([]);
  await ctx.close();
});
