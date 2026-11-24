import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/** T1.14 — invitations in real browsers (test environment). */
async function register(page: Page, name: string) {
  const email = `iv-${randomUUID()}@example.test`;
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

async function newCampaign(page: Page): Promise<string> {
  await page.goto('/campaigns/new');
  await page.getByLabel('Campaign name').fill(`Invites ${randomUUID().slice(0, 6)}`);
  await page.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop() ?? '';
}

const panel = (p: Page) => p.getByRole('region', { name: 'Invitations' });

test('owner creates a link shown once, sees it listed without the code, and revokes it', async ({
  page,
}) => {
  await register(page, 'Inviting Owner');
  await newCampaign(page);
  await page.getByRole('button', { name: '✉ Invite players' }).click();
  await panel(page).getByLabel('Join as').selectOption('spectator');
  await panel(page).getByLabel('Link expires after').selectOption('24');
  await panel(page).getByRole('button', { name: 'Create invitation link' }).click();

  const link = panel(page).getByLabel('Invitation link', { exact: true });
  await expect(link).toHaveValue(/^http:\/\/localhost:3000\/join#[A-Za-z0-9_-]{43}$/);
  const url = await link.inputValue();
  const code = url.split('#')[1] ?? '';
  await expect(panel(page)).toContainText('it will not be shown again');

  const rows = panel(page).getByTestId('invite-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Spectator · 0/1 used · Open');

  // Shown once: after a reload the link is gone and nowhere on the page.
  await page.reload();
  await expect(panel(page).getByLabel('Invitation link', { exact: true })).toHaveCount(0);
  expect(await page.content()).not.toContain(code);
  await page.getByRole('button', { name: '✉ Invite players' }).click();
  await expect(panel(page).getByLabel('Invitation link', { exact: true })).toHaveCount(0);

  await panel(page).getByTestId('invite-row').getByRole('button', { name: 'Revoke' }).click();
  await expect(panel(page).getByRole('status')).toContainText('Invitation revoked');
  await expect(panel(page).getByTestId('invite-row').first()).toContainText('Revoked');

  // The link's page exists (redemption itself arrives in T1.15).
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Join a campaign' })).toBeVisible();
});

test('players do not get the invitations panel', async ({ page, browser }) => {
  await register(page, 'Owner For Player');
  const id = await newCampaign(page);
  const context = await browser.newContext();
  const player = await context.newPage();
  const email = await register(player, 'Plain Player');
  await withTestDb(async (db) => seedMember(db, id, await profileIdForEmail(db, email), 'player'));
  await player.goto(`/campaigns/${id}`);
  await expect(player.getByRole('region', { name: 'Members', exact: true })).toBeVisible();
  await expect(panel(player)).toHaveCount(0);
  await context.close();
});
