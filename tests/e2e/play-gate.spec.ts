import { createCampaign } from './fixtures/campaign';
import { confirmEmail } from './fixtures/confirm-email';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.15 — the play gate in the browser. A player without a ready character who opens the
 * table URL directly gets a "not ready yet" screen pointing to the lobby, not the table.
 * A DM waiver lets them in; when the DM revokes it, the open table closes for them live.
 */

async function register(page: Page, name: string) {
  const email = `pg-${randomUUID()}@example.test`;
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

test('direct table URL without a ready character → not-ready screen; a waiver lets in; revoking closes it live', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Gate DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Gate ${suffix}`);
  const table = `/campaigns/${campaignId}/play`;

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const playerName = `Gate Player ${suffix}`;
  const email = await register(player, playerName);
  let profileId = '';
  await withTestDb(async (c) => {
    profileId = await profileIdForEmail(c, email);
    await seedMember(c, campaignId, profileId, 'player');
  });
  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  // Typing the table URL directly: not let in.
  await player.goto(table);
  await expect(player.getByTestId('live-not-ready')).toBeVisible();
  await expect(player.getByTestId('live-scene-name')).toHaveCount(0);
  await player.getByRole('link', { name: 'See what is missing' }).click();
  await expect(player).toHaveURL(new RegExp(`/campaigns/${campaignId}$`));

  // The DM still runs the table normally.
  await dm.goto(table);
  await expect(dm.getByTestId('live-status')).toHaveAttribute('data-status', 'live');

  // A draft character plus a DM waiver: the player gets in.
  await withTestDb(async (c) => {
    const actor = await c.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Sketch', 'draft') RETURNING id`,
      [campaignId, profileId],
    );
    const actorId = actor.rows[0]?.id ?? '';
    await c.query(
      `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
      [campaignId, profileId, actorId],
    );
    await c.query(
      `UPDATE campaigns SET settings = jsonb_set(settings, '{characters,allowTemporaryIncompleteOverride}', 'true') WHERE id = $1`,
      [campaignId],
    );
  });
  await dm.goto(`/campaigns/${campaignId}/characters`);
  await dm.getByTestId('party-characters').getByRole('link', { name: 'Sketch' }).click();
  const panel = dm.getByTestId('waiver-panel');
  await panel.getByLabel('Reason').fill('First session');
  await panel.getByRole('button', { name: `Allow ${playerName} to play` }).click();
  await expect(panel.getByTestId('active-waivers')).toBeVisible();
  const waiverId = await withTestDb(async (c) => {
    const r = await c.query<{ id: string }>(
      `SELECT id FROM character_waivers WHERE campaign_id = $1 AND revoked_at IS NULL`,
      [campaignId],
    );
    return r.rows[0]?.id ?? '';
  });
  expect(waiverId).not.toBe('');

  await player.goto(table);
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(player.getByTestId('live-not-ready')).toHaveCount(0);

  // The DM revokes it: the player's open table closes on its own.
  await panel.getByRole('button', { name: 'Revoke' }).click();
  await expect(player.getByTestId('live-not-ready')).toBeVisible({ timeout: 10_000 });

  expect(errors).toEqual([]);
  await ctx.close();
});

test('a refused join is tried again by itself, without a page refresh', async ({ page }) => {
  await register(page, 'Retry DM');
  const id = await createCampaign(page, `Retry ${randomUUID().slice(0, 6)}`);
  let joins = 0;
  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const ask = /^42(\d+)\["campaign\.join"/.exec(String(m));
      if (ask && ++joins === 1) {
        const error = { code: 'RATE_LIMITED', message: 'Too many requests.', retryable: true };
        ws.send(`43${ask[1]}[${JSON.stringify({ ok: false, error })}]`);
      } else server.send(m);
    });
  });
  await page.goto(`/campaigns/${id}/play`);
  await expect(page.getByText('Could not reach the game')).toBeVisible();
  await expect(page.locator('[data-testid="live-status"][data-status="live"]')).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByText('Could not reach the game')).toHaveCount(0);
  expect(joins).toBe(2);
});
