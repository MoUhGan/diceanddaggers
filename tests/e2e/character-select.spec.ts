import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.09 — a player with several characters chooses the one they will play. Exactly one is
 * marked "Playing"; choosing another switches; the choice survives a reload and leads the
 * campaign home card; a rejected character cannot be chosen.
 */

async function register(page: Page, name: string) {
  const email = `cs-${randomUUID()}@example.test`;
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

async function create(p: Page, campaignId: string, name: string) {
  await p.goto(`/campaigns/${campaignId}/characters`);
  await p.getByRole('button', { name: '✚ New character' }).click();
  await p.getByLabel('Character name').fill(name);
  await p.getByRole('button', { name: 'Create character' }).click();
  await expect(p).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await p.goto(p.url().replace(/\/builder$/, ''));
  return p.url().split('/').pop() ?? '';
}

test('choose which character to play, switch, and it sticks', async ({ page: dm, browser }) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Select DM ${suffix}`);
  await dm.goto('/campaigns/new');
  await dm.getByLabel('Campaign name').fill(`Select ${suffix}`);
  await dm.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(dm).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = dm.url().split('/').pop() ?? '';

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Select Player ${suffix}`);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, email), 'player'),
  );
  const errors: string[] = [];
  player.on('pageerror', (e) => errors.push(e.message));

  const wren = await create(player, campaignId, 'Wren');
  const finch = await create(player, campaignId, 'Finch');
  const bramble = await create(player, campaignId, 'Bramble');
  await withTestDb((c) =>
    c.query(`UPDATE actors SET creation_status = 'rejected' WHERE id = $1`, [bramble]),
  );

  await player.goto(`/campaigns/${campaignId}/characters`);
  const card = (id: string) => player.locator(`[data-character-id="${id}"]`);
  await expect(card(bramble).getByRole('button')).toHaveCount(0); // rejected: not choosable
  await card(wren).getByRole('button', { name: 'Play Wren' }).click();
  await expect(card(wren)).toContainText('Playing');
  await expect(card(wren).getByRole('button')).toHaveCount(0);
  await expect(card(finch).getByRole('button', { name: 'Play Finch' })).toBeVisible();

  // The campaign home leads with the chosen character, though Finch is newer.
  await player.goto(`/campaigns/${campaignId}`);
  await expect(player.getByTestId('your-character')).toContainText('Wren');

  // Switch to Finch; it sticks across a reload, and only one is "Playing".
  await player.goto(`/campaigns/${campaignId}/characters`);
  await card(finch).getByRole('button', { name: 'Play Finch' }).click();
  await expect(card(finch)).toContainText('Playing');
  await player.reload();
  await expect(card(finch)).toContainText('Playing');
  await expect(card(wren)).not.toContainText('Playing');
  await expect(player.getByTestId('my-characters')).toContainText('Playing');
  expect(
    await withTestDb(async (c) => {
      const r = await c.query<{ s: string }>(
        `SELECT m.selected_actor_id AS s FROM campaign_members m JOIN profiles p ON p.id = m.profile_id
          JOIN "user" u ON u.id = p.auth_user_id WHERE m.campaign_id = $1 AND u.email = $2`,
        [campaignId, email],
      );
      return r.rows[0]?.s;
    }),
  ).toBe(finch);

  // The character page shows it too; choosing never changed the draft's status.
  await player.goto(`/campaigns/${campaignId}/characters/${finch}`);
  await expect(player.getByTestId('character-playing')).toBeVisible();
  await expect(player.getByTestId('character-status')).toHaveText('Draft');

  expect(errors).toEqual([]);
  await ctx.close();
});
