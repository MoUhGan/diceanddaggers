import { openMapFold, openSceneSwitcher } from './fixtures/table';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.36 — the player's game connection drops mid-game (simulated by intercepting the
 * WebSocket: open sockets are closed and new ones refused until "back online"; Chromium's
 * offline mode does not close an open WebSocket). The table shows it is
 * reconnecting; the DM keeps playing; a move the player makes while offline is held and
 * sent once the connection is back (same command, applied once); the player's view then
 * converges with everything that happened meanwhile.
 */

async function register(page: Page, name: string) {
  const email = `rc-${randomUUID()}@example.test`;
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

test('offline player: reconnecting shown, offline move applied once after reconnect, view converges', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  const sceneName = `Marsh ${suffix}`;

  await register(dm, 'Reconnect DM');
  const campaignId = await createCampaign(dm, `Reconnect ${suffix}`);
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
  // A switchable game connection for the player.
  let offline = false;
  const open: WebSocketRoute[] = [];
  await player.routeWebSocket(/\/socket\.io\//, (ws) => {
    if (offline) {
      void ws.close({ code: 1001, reason: 'offline' });
      return;
    }
    const server = ws.connectToServer();
    open.push(ws);
    ws.onClose(() => void server.close());
  });
  const dropConnection = async () => {
    offline = true;
    for (const ws of open.splice(0)) await ws.close({ code: 1001, reason: 'offline' });
  };
  const playerEmail = await register(player, 'Reconnect Player');
  await withTestDb(async (c) => {
    const profileId = await profileIdForEmail(c, playerEmail);
    await seedMember(c, campaignId, profileId, 'player');
    const actor = await c.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Wren (PC)', 'draft') RETURNING id`,
      [campaignId, profileId],
    );
    for (const [label, actorId] of [
      ['Wren', actor.rows[0]?.id ?? null],
      ['Heron', null],
    ] as const) {
      await c.query(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
         SELECT $1, s.id, l.id, $2, $3, 1.5, 1.5 FROM scenes s JOIN scene_layers l ON l.scene_id = s.id AND l.layer_key = 'tokens'
          WHERE s.campaign_id = $1`,
        [campaignId, actorId, label],
      );
    }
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
  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(player.getByTestId('map-board')).toHaveAttribute('data-status', 'ready');
  await player.getByRole('tab', { name: 'Map' }).click(); // the token list

  // The player's network drops.
  await dropConnection();
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'reconnecting');

  // Meanwhile the DM moves the Heron and adds a marker.
  await tokenRow(dm, 'Heron').getByRole('button').click();
  await dm.locator('.map-canvas-host').focus();
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown']) {
    await dm.keyboard.press(key);
  }
  await expect(tokenRow(dm, 'Heron')).toContainText('square 4, 2');
  await openMapFold(dm, 'Add a pin, shape or note');
  await dm.getByLabel('Map label').fill('Sunken boat');
  await dm.getByRole('button', { name: 'Add to map' }).click();
  await expect(dm.getByTestId('object-list')).toContainText('Sunken boat');

  // The offline player moves Wren one square: shown at once, held until reconnected.
  await tokenRow(player, 'Wren').getByRole('button').click();
  await player.locator('.map-canvas-host').focus();
  await player.keyboard.press('ArrowDown');

  // Back online: the view catches up and the held move is applied — exactly once.
  offline = false;
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live', {
    timeout: 30_000,
  });
  await expect(tokenRow(player, 'Heron')).toContainText('square 4, 2');
  await expect(player.getByTestId('object-list')).toContainText('Sunken boat');
  await expect(tokenRow(dm, 'Wren')).toContainText('square 1, 2', { timeout: 30_000 });
  await expect(player.getByTestId('table-notice')).toHaveCount(0);
  const moves = await withTestDb(async (c) => {
    const r = await c.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM game_events e JOIN tokens t ON t.id::text = e.payload->>'tokenId'
        WHERE e.campaign_id = $1 AND e.event_type = 'token.moved' AND t.label = 'Wren'`,
      [campaignId],
    );
    return Number(r.rows[0]?.n);
  });
  expect(moves).toBe(1);
  await ctx.close();
});
