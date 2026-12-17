import { createCampaign } from './fixtures/campaign';
import { confirmEmail } from './fixtures/confirm-email';
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/** T1.13 — campaign members in two real browsers (owner + player). */
async function register(page: Page, name: string) {
  const email = `mb-${randomUUID()}@example.test`;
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

async function setup(page: Page, browser: Browser) {
  const tag = randomUUID().slice(0, 6);
  await register(page, `Owner ${tag}`);
  const id = await createCampaign(page, `Members ${tag}`);

  const context = await browser.newContext();
  const player = await context.newPage();
  const playerName = `Player ${tag}`;
  const email = await register(player, playerName);
  await withTestDb(async (db) => seedMember(db, id, await profileIdForEmail(db, email), 'player'));
  return { id, tag, player, playerName, context };
}

// The campaign home's Members panel (it holds the member card, also named Members).
const members = (p: Page) => p.getByRole('region', { name: 'Members', exact: true }).first();

test('player sees the roster read-only; owner changes the role; removal and reactivation take effect', async ({
  page,
  browser,
}) => {
  const { id, tag, player, playerName, context } = await setup(page, browser);

  await player.goto(`/campaigns/${id}`);
  await expect(members(player)).toContainText(`Owner ${tag}`);
  await expect(members(player)).toContainText(`${playerName} (you)`);
  await expect(members(player).getByRole('button', { name: /^Manage/ })).toHaveCount(0);

  await page.reload();
  await members(page)
    .getByRole('button', { name: `Manage ${playerName}` })
    .click();
  await members(page).getByLabel('Role').selectOption('spectator');
  await members(page).getByLabel('Spectator may use party chat').check();
  await members(page).getByRole('button', { name: 'Save' }).click();
  await expect(members(page).getByRole('status')).toHaveText(`${playerName} updated.`);

  await player.reload();
  await expect(
    members(player).getByTestId('member-row').filter({ hasText: playerName }),
  ).toContainText('Spectator');

  // The owner has no Manage button on themselves and no Leave button.
  await expect(members(page).getByRole('button', { name: `Manage Owner ${tag}` })).toHaveCount(0);
  await expect(members(page).getByRole('button', { name: 'Leave campaign…' })).toHaveCount(0);

  await members(page)
    .getByRole('button', { name: `Manage ${playerName}` })
    .click();
  await members(page).getByRole('button', { name: 'Remove from campaign' }).click();
  await expect(members(page).getByRole('status')).toHaveText(
    `${playerName} was removed from the campaign.`,
  );
  await player.reload();
  await expect(player.getByTestId('campaign-missing')).toBeVisible();

  const former = members(page).getByRole('list', { name: 'Former members' });
  await former.getByRole('button', { name: 'Reactivate' }).click();
  await expect(members(page).getByRole('status')).toContainText('can access the campaign again');
  await player.reload();
  await expect(player.getByTestId('campaign-title')).toHaveText(`Members ${tag}`);
  await context.close();
});

test('a player can leave the campaign after confirming', async ({ page, browser }) => {
  const { id, tag, player, context } = await setup(page, browser);
  await player.goto(`/campaigns/${id}`);
  await members(player).getByRole('button', { name: 'Leave campaign…' }).click();
  await members(player).getByRole('button', { name: 'Yes, leave' }).click();
  await expect(player).toHaveURL(/\/campaigns$/);
  await expect(player.getByText(`Members ${tag}`)).toHaveCount(0);
  await player.goto(`/campaigns/${id}`);
  await expect(player.getByTestId('campaign-missing')).toBeVisible();
  await context.close();
});
