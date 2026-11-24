import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.12 — the DM lets a player play with an unfinished character. With the campaign setting
 * off, the panel explains how to enable it; with it on, the DM issues a waiver (reason and
 * length), sees it active, and revokes it. The player never sees the panel.
 */

async function register(page: Page, name: string) {
  const email = `wv-${randomUUID()}@example.test`;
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

const waiverRow = (actorId: string) =>
  withTestDb(async (c) => {
    const r = await c.query<{ active: boolean; revoked: boolean; reason: string; days: number }>(
      `SELECT (revoked_at IS NULL AND expires_at > now()) AS active, revoked_at IS NOT NULL AS revoked,
              reason, round(extract(epoch FROM expires_at - created_at) / 86400)::int AS days
         FROM character_waivers WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [actorId],
    );
    return r.rows[0] ?? null;
  });

test('the DM issues and revokes a waiver for an unfinished character', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Waiver DM ${suffix}`);
  await dm.goto('/campaigns/new');
  await dm.getByLabel('Campaign name').fill(`Waivers ${suffix}`);
  await dm.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(dm).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = dm.url().split('/').pop() ?? '';

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const playerName = `Waiver Player ${suffix}`;
  const email = await register(player, playerName);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, email), 'player'),
  );
  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  await player.goto(`/campaigns/${campaignId}/characters`);
  await player.getByRole('button', { name: '✚ New character' }).click();
  await player.getByLabel('Character name').fill('Sketch');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  const sheetUrl = player.url();
  const actorId = sheetUrl.split('/').pop() ?? '';
  await expect(player.getByTestId('waiver-panel')).toHaveCount(0); // never for the player

  // Setting off: the panel explains how to turn it on.
  await dm.goto(sheetUrl);
  await expect(dm.getByTestId('waiver-panel')).toContainText('in the campaign settings');
  await expect(dm.getByRole('button', { name: /^Allow / })).toHaveCount(0);

  // Setting on: issue a one-week waiver.
  await dm.goto(`/campaigns/${campaignId}`);
  await dm.getByRole('button', { name: '⚙ Campaign settings' }).click();
  const manage = dm.getByRole('region', { name: 'Manage campaign' });
  await manage.getByLabel('I may let an incomplete character play temporarily').check();
  await manage.getByRole('button', { name: 'Save changes' }).click();
  await expect(manage.getByRole('status')).toHaveText('Saved.');
  await dm.goto(sheetUrl);
  const panel = dm.getByTestId('waiver-panel');
  await panel.getByLabel('Reason').fill('Joining before the sheet is done');
  await panel.getByLabel('For how long').selectOption({ label: '1 week' });
  await panel.getByRole('button', { name: `Allow ${playerName} to play` }).click();
  await expect(panel.getByTestId('active-waivers')).toContainText(
    'Joining before the sheet is done',
  );
  expect(await waiverRow(actorId)).toEqual({
    active: true,
    revoked: false,
    reason: 'Joining before the sheet is done',
    days: 7,
  });
  await dm.reload();
  await expect(dm.getByTestId('active-waivers')).toBeVisible(); // persisted

  // Revoke: the form comes back; the row is kept but revoked.
  await dm.getByTestId('active-waivers').getByRole('button', { name: 'Revoke' }).click();
  await expect(dm.getByText('Waiver revoked.')).toBeVisible();
  await expect(dm.getByTestId('active-waivers')).toHaveCount(0);
  expect(await waiverRow(actorId)).toMatchObject({ active: false, revoked: true });

  // A co-DM's own draft never offers a waiver: waivers are only for players (T2.16).
  const coCtx = await browser.newContext();
  const coDm = await coCtx.newPage();
  const coEmail = await register(coDm, `Waiver CoDM ${suffix}`);
  const coActor = await withTestDb(async (c) => {
    const id = await profileIdForEmail(c, coEmail);
    await seedMember(c, campaignId, id, 'co_dm');
    const r = await c.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Helper', 'draft') RETURNING id`,
      [campaignId, id],
    );
    return r.rows[0]?.id ?? '';
  });
  await dm.goto(`/campaigns/${campaignId}/characters/${coActor}`);
  await expect(dm.getByTestId('character-sheet')).toBeVisible();
  await expect(dm.getByTestId('waiver-panel')).toHaveCount(0);
  await coCtx.close();

  expect(errors).toEqual([]);
  await ctx.close();
});
