import { randomUUID } from 'node:crypto';
import { confirmEmail } from './fixtures/confirm-email';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/** T1.12 — campaign lifecycle in real browsers (test environment). */
async function register(page: Page, name: string) {
  const email = `lc-${randomUUID()}@example.test`;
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

/**
 * New campaign asks only how to start the story (owner request 2026-11-24): picking a card
 * creates a draft and opens the Story page. The story normally names it; here the test names
 * it in the database so the rest of the lifecycle can be followed by name.
 */
async function createCampaign(page: Page, name: string, ownerEmail: string): Promise<string> {
  await page.goto('/campaigns');
  await page.getByRole('link', { name: 'Create Campaign' }).click();
  await expect(page).toHaveURL(/\/campaigns\/new$/);
  // Double click on purpose: the Idempotency-Key makes it one campaign.
  await page.getByRole('button', { name: /^Write it myself/ }).dblclick();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/story/);
  const id = /\/campaigns\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
  const owned = await withTestDb(async (c) => {
    const pid = await profileIdForEmail(c, ownerEmail);
    await c.query(`UPDATE campaigns SET name = $2 WHERE id = $1`, [id, name]);
    const r = await c.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM campaigns WHERE owner_profile_id = $1 AND deleted_at IS NULL`,
      [pid],
    );
    return Number(r.rows[0]?.n);
  });
  expect(owned).toBe(1); // not two
  await page.goto(`/campaigns/${id}`);
  await expect(page.getByTestId('campaign-title')).toHaveText(name);
  return id;
}

async function newPlayer(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const email = await register(page, 'Player Two');
  return { context, page, email };
}

test('owner: create (double click = one), activate, edit, archive read-only, unarchive', async ({
  page,
}) => {
  const ownerEmail = await register(page, 'Owner One');
  const name = `Saga ${randomUUID().slice(0, 6)}`;
  const id = await createCampaign(page, name, ownerEmail);
  await expect(page.getByTestId('campaign-status')).toHaveText('Draft');

  await page.goto('/campaigns');
  await expect(page.getByText(name, { exact: true })).toHaveCount(1); // not two

  await page.goto(`/campaigns/${id}`);
  await page.getByRole('button', { name: 'Campaign settings' }).click();
  const manage = page.getByRole('region', { name: 'Manage campaign' });
  await manage.getByRole('button', { name: 'Activate campaign' }).click();
  await expect(page.getByTestId('campaign-status')).toHaveText('Active');

  await manage.getByLabel('Campaign name').fill(`${name} II`);
  await manage.getByLabel('I approve characters before they can play').check();
  await manage.getByRole('button', { name: 'Save changes' }).click();
  await expect(manage.getByRole('status')).toHaveText('Saved.');
  await page.reload();
  await expect(page.getByTestId('campaign-title')).toHaveText(`${name} II`);
  await expect(page.getByRole('list', { name: 'Character rules' })).toContainText(
    'DM approves characters: yes',
  );
  await page.getByRole('button', { name: 'Campaign settings' }).click();

  await manage.getByRole('button', { name: 'Archive campaign' }).click();
  await expect(page.getByTestId('campaign-status')).toHaveText('Archived');
  await expect(manage.getByLabel('Campaign name')).toBeDisabled();
  await manage.getByRole('button', { name: 'Unarchive campaign' }).click();
  await expect(page.getByTestId('campaign-status')).toHaveText('Active');
  await expect(manage.getByLabel('Campaign name')).toBeEnabled();
});

test('delete needs confirmation; deleted campaign disappears for members; owner restores it', async ({
  page,
  browser,
}) => {
  const ownerEmail = await register(page, 'Owner Two');
  const name = `Doomed ${randomUUID().slice(0, 6)}`;
  const id = await createCampaign(page, name, ownerEmail);
  const player = await newPlayer(browser);
  await withTestDb(async (db) =>
    seedMember(db, id, await profileIdForEmail(db, player.email), 'player'),
  );

  // Player: read-only overview, no owner controls.
  await player.page.goto(`/campaigns/${id}`);
  await expect(player.page.getByTestId('campaign-title')).toHaveText(name);
  await expect(player.page.getByRole('region', { name: 'Manage campaign' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Campaign settings' }).click();

  const manage = page.getByRole('region', { name: 'Manage campaign' });
  await manage.getByRole('button', { name: 'Delete campaign…' }).click();
  await manage.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('campaign-title')).toHaveText(name); // still here
  await manage.getByRole('button', { name: 'Delete campaign…' }).click();
  await expect(manage.getByRole('button', { name: 'Yes, delete campaign' })).toBeDisabled();
  await manage.getByTestId('confirm-campaign-name').fill('DELETE');
  await manage
    .getByLabel('I understand that everyone in this campaign loses access to it.')
    .check();
  await manage.getByRole('button', { name: 'Yes, delete campaign' }).click();
  await expect(page).toHaveURL(/\/campaigns\?deleted=1$/);
  await expect(page.getByRole('status')).toContainText('Campaign deleted');

  await player.page.reload();
  await expect(player.page.getByTestId('campaign-missing')).toBeVisible();
  await player.page.goto('/campaigns');
  await expect(player.page.getByText(name, { exact: true })).toHaveCount(0);

  const trash = page.getByRole('region', { name: 'Recently deleted' });
  await trash.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('status')).toContainText('was restored');
  await expect(page.getByRole('region', { name: 'Your campaigns' })).toContainText(name);

  await player.page.goto(`/campaigns/${id}`);
  await expect(player.page.getByTestId('campaign-title')).toHaveText(name);
  await player.context.close();
});

test('outsider opening a campaign URL sees "not found", not the campaign', async ({
  page,
  browser,
}) => {
  const ownerEmail = await register(page, 'Owner Three');
  const name = `Private ${randomUUID().slice(0, 6)}`;
  const id = await createCampaign(page, name, ownerEmail);
  const outsider = await newPlayer(browser);
  await outsider.page.goto(`/campaigns/${id}`);
  await expect(outsider.page.getByTestId('campaign-missing')).toBeVisible();
  await expect(outsider.page.getByText(name)).toHaveCount(0);
  await outsider.context.close();
});

test('one campaign page: the DM has Story and no Overview, players keep Overview', async ({
  page,
  browser,
}) => {
  const ownerEmail = await register(page, 'Owner Four');
  const name = `Single ${randomUUID().slice(0, 6)}`;
  const id = await createCampaign(page, name, ownerEmail);
  const menu = async (p: Page) => {
    await p.getByRole('button', { name: 'Menu' }).click();
    await expect(p.locator('.site-menu-item', { hasText: 'Homebrew' })).toBeVisible();
    return p.locator('.site-menu-item').allTextContents();
  };

  // The campaign's own address opens the Story page; without a story it shows everything.
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/story$`));
  await expect(page.getByTestId('story-start-blank')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Members' }).first()).toContainText('Owner Four');
  const dmItems = await menu(page);
  expect(dmItems).toContain('Story');
  expect(dmItems).not.toContain('Overview');
  await page.reload();

  // With a story, the same things are in the outline.
  await page.getByTestId('story-start-blank').click();
  const outline = page.getByRole('navigation', { name: 'Story outline' });
  await outline.getByRole('button', { name: 'Players', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Story part' })).toContainText('Owner Four');
  await outline.getByRole('button', { name: 'About and rules' }).click();
  await expect(page.getByRole('list', { name: 'Character rules' })).toBeVisible();
  await outline.getByRole('button', { name: 'Campaign settings' }).click();
  await expect(page.getByRole('region', { name: 'Manage campaign' })).toBeVisible();

  const other = await newPlayer(browser);
  const profile = await withTestDb(async (db) => {
    const pid = await profileIdForEmail(db, other.email);
    await seedMember(db, id, pid, 'player');
    return pid;
  });
  await other.page.goto(`/campaigns/${id}`);
  await expect(other.page.getByTestId('your-character')).toBeVisible();
  const playerItems = await menu(other.page);
  expect(playerItems).toContain('Overview');
  expect(playerItems).not.toContain('Story');

  // A co-DM who may not read the DM notes still gets the campaign page, without the story.
  await withTestDb((db) =>
    db.query(
      `UPDATE campaign_members SET role = 'co_dm' WHERE campaign_id = $1 AND profile_id = $2`,
      [id, profile],
    ),
  );
  await other.page.goto(`/campaigns/${id}`);
  await expect(other.page.getByText('has not shared the story with you')).toBeVisible();
  await expect(other.page.getByRole('region', { name: 'Members' }).first()).toContainText(
    'Owner Four',
  );
  await expect(other.page.getByTestId('story-start-blank')).toHaveCount(0);
  await other.context.close();
});
