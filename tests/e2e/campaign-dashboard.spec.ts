import { randomUUID } from 'node:crypto';
import { confirmEmail } from './fixtures/confirm-email';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedCampaign, seedMember, withTestDb } from './fixtures/db';

/** T1.11 — app shell and campaign dashboard in a real browser (test environment). */
async function register(page: Page) {
  const email = `cd-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill('Dash Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);
  return email;
}

test('shell shows sign-in links when signed out; dashboard requires sign-in', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Campaigns' })).toHaveCount(0);
  await page.goto('/campaigns');
  await expect(page).toHaveURL(/\/login\?next=%2Fcampaigns$/);
});

test('new account: empty state with guidance and a Create Campaign action', async ({ page }) => {
  await register(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Campaigns' })
    .click();
  await expect(page.getByTestId('campaigns-empty')).toContainText('No campaigns yet');
  await expect(page.getByRole('link', { name: 'Create Campaign' })).toBeVisible();
});

test('cards per role, archived section, most recent first; other campaigns invisible', async ({
  page,
}) => {
  const email = await register(page);
  const tag = randomUUID().slice(0, 6);
  await withTestDb(async (db) => {
    const me = await profileIdForEmail(db, email);
    // Someone else's DM profile owns the campaigns I'm only a member of.
    const otherEmail = `cd-owner-${randomUUID()}@example.test`;
    const u = await db.query<{ id: string }>(
      `INSERT INTO "user" (id, name, email) VALUES ($1, 'Other DM', $2) RETURNING id`,
      [`cd-owner-${tag}`, otherEmail],
    );
    const other = (
      await db.query<{ id: string }>(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, 'Other DM') RETURNING id`,
        [u.rows[0]?.id],
      )
    ).rows[0]?.id as string;
    await seedCampaign(db, {
      ownerProfileId: me,
      name: `Mine ${tag}`,
      ageMinutes: 1,
      description: 'My own table.',
    });
    const asPlayer = await seedCampaign(db, {
      ownerProfileId: other,
      name: `Played ${tag}`,
      ageMinutes: 5,
    });
    await seedMember(db, asPlayer, me, 'player');
    const asSpectator = await seedCampaign(db, {
      ownerProfileId: other,
      name: `Watched ${tag}`,
      ageMinutes: 6,
    });
    await seedMember(db, asSpectator, me, 'spectator');
    const old = await seedCampaign(db, {
      ownerProfileId: other,
      name: `Old ${tag}`,
      status: 'archived',
      ageMinutes: 9,
    });
    await seedMember(db, old, me, 'co_dm');
    await seedCampaign(db, { ownerProfileId: other, name: `Secret ${tag}` }); // not a member
  });

  await page.goto('/campaigns');
  const current = page.getByRole('region', { name: 'Your campaigns' });
  const cards = current.getByTestId('campaign-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText(`Mine ${tag}`);
  await expect(cards.nth(0)).toContainText('Owner DM');
  await expect(cards.nth(0)).toContainText('Most recent');
  await expect(cards.nth(0).getByRole('link', { name: 'Manage Campaign' })).toHaveAttribute(
    'href',
    /^\/campaigns\/[0-9a-f-]{36}$/,
  );
  await expect(cards.nth(1)).toContainText('Player');
  await expect(cards.nth(1).getByRole('link', { name: 'Open Campaign' })).toBeVisible();
  await expect(cards.nth(2).getByRole('link', { name: 'View Campaign' })).toBeVisible();

  const archived = page.getByRole('region', { name: 'Archived' });
  await expect(archived.getByTestId('campaign-card')).toHaveCount(1);
  await expect(archived).toContainText('Co-DM');

  await expect(page.getByText(`Secret ${tag}`)).toHaveCount(0);
});

test('API failure shows an error with a working retry', async ({ page }) => {
  await register(page);
  let fail = true;
  await page.route('**/api/campaigns*', (route) =>
    fail ? route.fulfill({ status: 503, body: '{}' }) : route.continue(),
  );
  await page.goto('/campaigns');
  await expect(page.getByTestId('campaigns-error')).toContainText('Could not load your campaigns');
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('campaigns-empty')).toBeVisible();
});
