import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.37 — presence on the live table, two browsers. Each sees the other "Online"; a second
 * tab of the same player is still one entry; when the player closes every tab, the DM sees
 * them go "Offline" after the short reconnection grace period. (Away timing — ~45 s — is
 * covered by unit and socket integration tests with short or fake clocks.)
 */

async function register(page: Page, name: string) {
  const email = `pr-${randomUUID()}@example.test`;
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

const entry = (page: Page, name: string) =>
  page.getByTestId('party').locator('li', { hasText: name });

test('party list: both online, two tabs count once, closing every tab → offline', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  const dmName = `Presence DM ${suffix}`;
  const playerName = `Presence Player ${suffix}`;

  await register(dm, dmName);
  await dm.goto('/campaigns/new');
  await dm.getByLabel('Campaign name').fill(`Presence ${suffix}`);
  await dm.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(dm).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = dm.url().split('/').pop() ?? '';

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const playerEmail = await register(player, playerName);
  await withTestDb(async (c) => {
    await seedMember(c, campaignId, await profileIdForEmail(c, playerEmail), 'player');
  });
  // The player has a ready, chosen character (T2.15 play gate).
  await withTestDb(async (c) =>
    makePlayable(c, campaignId, await profileIdForEmail(c, playerEmail)),
  );

  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  await dm.goto(`/campaigns/${campaignId}/play`);
  await expect(dm.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(entry(dm, dmName)).toHaveAttribute('data-presence', 'online');
  await expect(entry(dm, dmName)).toContainText('(you)');
  await expect(entry(dm, playerName)).toHaveAttribute('data-presence', 'offline');
  await expect(entry(dm, playerName)).toContainText('Offline'); // written out, not colour only

  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(entry(player, dmName)).toHaveAttribute('data-presence', 'online');
  await expect(entry(player, playerName)).toHaveAttribute('data-presence', 'online');
  await expect(entry(dm, playerName)).toHaveAttribute('data-presence', 'online');

  // A second tab of the same player: still one entry.
  const tab2 = await ctx.newPage();
  tab2.on('pageerror', (e) => errors.push(e.message));
  await tab2.goto(`/campaigns/${campaignId}/play`);
  await expect(tab2.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(entry(dm, playerName)).toHaveCount(1);

  // Closing one tab keeps the player online.
  await player.close();
  await dm.waitForTimeout(16_000); // longer than grace + one sweep
  await expect(entry(dm, playerName)).toHaveAttribute('data-presence', 'online');

  // Closing the last tab: offline after the grace period (~10 s) and one sweep (~5 s).
  await tab2.close();
  await expect(entry(dm, playerName)).toHaveAttribute('data-presence', 'offline', {
    timeout: 30_000,
  });
  await expect(entry(dm, dmName)).toHaveAttribute('data-presence', 'online');
  expect(errors).toEqual([]);
  await ctx.close();
});
