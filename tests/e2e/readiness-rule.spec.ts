import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.08 — the DM picks the readiness rule. Switching the campaign to "Freeform" in its
 * settings shows on the overview, and a player's name-only character then passes the ready
 * check and can be marked ready; switching back makes the same check strict again.
 */

async function register(page: Page, name: string) {
  const email = `rr-${randomUUID()}@example.test`;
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

async function setRule(dm: Page, campaignId: string, rule: 'Freeform' | 'Tabletop basic') {
  await dm.goto(`/campaigns/${campaignId}`);
  await dm.getByRole('button', { name: '⚙ Campaign settings' }).click();
  const manage = dm.getByRole('region', { name: 'Manage campaign' });
  await manage.getByLabel('What a character needs to be ready').selectOption({ label: rule });
  await manage.getByRole('button', { name: 'Save changes' }).click();
  await expect(manage.getByRole('status')).toHaveText('Saved.');
}

test('the DM switches the readiness rule; the player’s ready check follows it', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Rule DM ${suffix}`);
  await dm.goto('/campaigns/new');
  await dm.getByLabel('Campaign name').fill(`Rules ${suffix}`);
  await dm.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(dm).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = dm.url().split('/').pop() ?? '';
  await expect(dm.getByTestId('readiness-rule')).toContainText('Tabletop basic');

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Rule Player ${suffix}`);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, email), 'player'),
  );
  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  // Under Tabletop basic, a name alone is not enough.
  await player.goto(`/campaigns/${campaignId}/characters`);
  await player.getByRole('button', { name: '✚ New character' }).click();
  await player.getByLabel('Character name').fill('Moss');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  const sheet = player.url();
  await expect(player.getByTestId('missing-fields')).toContainText('Class or role');
  await expect(player.getByRole('button', { name: 'Mark ready' })).toBeDisabled();

  // The DM switches to Freeform; the overview says so.
  await setRule(dm, campaignId, 'Freeform');
  await dm.reload();
  await expect(dm.getByTestId('readiness-rule')).toContainText('only a name');

  // The same character now passes, and can be marked ready.
  await player.goto(sheet);
  await expect(player.getByTestId('missing-none')).toBeVisible();
  await player.getByRole('button', { name: 'Mark ready' }).click();
  await expect(player.getByTestId('character-status')).toHaveText('Ready');

  // Back to Tabletop basic: a new name-only character is held back again.
  await setRule(dm, campaignId, 'Tabletop basic');
  await player.goto(`/campaigns/${campaignId}/characters`);
  await player.getByRole('button', { name: '✚ New character' }).click();
  await player.getByLabel('Character name').fill('Fern');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  await expect(player.getByTestId('missing-fields')).toContainText('Armor Class');
  await expect(player.getByRole('button', { name: 'Mark ready' })).toBeDisabled();

  expect(errors).toEqual([]);
  await ctx.close();
});
