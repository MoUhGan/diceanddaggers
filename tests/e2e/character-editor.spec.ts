import { openSheetForm } from './fixtures/sheet';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.04 — the sheet editor with autosave. A player fills in the required fields; the ready
 * check empties and everything survives a reload. A bad value stays local with a message
 * while other fields still save. Two tabs editing at once never silently overwrite each
 * other. A sheet awaiting review is read-only for its owner.
 */

async function register(page: Page, name: string) {
  const email = `ed-${randomUUID()}@example.test`;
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

const saved = (p: Page) =>
  expect(p.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10_000 });

test('fill in a character with autosave; bad values, two tabs and a review lock behave', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Editor DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Editor ${suffix}`);

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Editor Player ${suffix}`);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, email), 'player'),
  );
  const errors: string[] = [];
  player.on('pageerror', (e) => errors.push(e.message));

  await player.goto(`/campaigns/${campaignId}/characters`);
  await player.getByRole('button', { name: 'New character' }).click();
  await player.getByLabel('Character name').fill('Wren');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  const sheetUrl = player.url();
  const actorId = sheetUrl.split('/').pop() ?? '';
  await expect(player.getByTestId('missing-fields')).toContainText('Class or role');

  // Fill in everything the default ready check needs.
  await openSheetForm(player);
  await player.getByLabel('Class or role').fill('Ranger');
  await player.getByLabel('Species (optional)').fill('Elf');
  await player.getByLabel('Level').fill('3');
  for (const [label, v] of [
    ['Strength', '10'],
    ['Dexterity', '16'],
    ['Constitution', '12'],
    ['Intelligence', '11'],
    ['Wisdom', '14'],
    ['Charisma', '8'],
  ] as const) {
    await openSheetForm(player);
    await player.locator('#sheet-details-form').getByLabel(label, { exact: true }).fill(v);
  }
  await player.getByLabel('Maximum HP').fill('24');
  await player.getByLabel('Current HP').fill('24');
  await player.getByLabel('Armor Class').fill('15');
  await player.getByLabel('Walking speed').fill('35');
  await player.getByLabel('Size (optional)').selectOption('medium');
  await openSheetForm(player);
  await player.getByLabel('Backstory & personality').fill('Raised by wolves.');
  await saved(player);
  await expect(player.getByTestId('missing-none')).toBeVisible();

  // On the server: a reload shows exactly what was typed.
  await player.reload();
  await openSheetForm(player);
  await expect(player.getByLabel('Class or role')).toHaveValue('Ranger');
  await expect(
    player.locator('#sheet-details-form').getByLabel('Dexterity', { exact: true }),
  ).toHaveValue('16');
  await expect(player.getByLabel('Walking speed')).toHaveValue('35');
  await expect(player.getByLabel('Size (optional)')).toHaveValue('medium');
  await openSheetForm(player);
  await expect(player.getByLabel('Backstory & personality')).toHaveValue('Raised by wolves.');
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');

  // A bad value stays local with a message; another field still saves.
  await openSheetForm(player);
  await player.locator('#sheet-details-form').getByLabel('Strength', { exact: true }).fill('40');
  await player.getByLabel('Appearance').fill('Green cloak');
  await expect(player.getByText('Use a whole number from 1 to 30.')).toBeVisible();
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'error');
  await expect
    .poll(async () =>
      withTestDb(async (c) => {
        const r = await c.query<{ a: string | null; s: number | null }>(
          `SELECT sheet_data->'profile'->>'appearance' AS a, (ability_scores->>'str')::int AS s FROM actors WHERE id = $1`,
          [actorId],
        );
        return r.rows[0];
      }),
    )
    .toEqual({ a: 'Green cloak', s: 10 });
  await openSheetForm(player);
  await player.locator('#sheet-details-form').getByLabel('Strength', { exact: true }).fill('18');
  await saved(player);

  // Two tabs: tab 2 still holds the old version when both edit.
  const tab2 = await ctx.newPage();
  tab2.on('pageerror', (e) => errors.push(e.message));
  await tab2.goto(sheetUrl);
  await openSheetForm(tab2);
  await expect(
    tab2.locator('#sheet-details-form').getByLabel('Strength', { exact: true }),
  ).toHaveValue('18');
  await openSheetForm(player);
  await player.getByLabel('Level').fill('4'); // only tab 1 touches level
  await player.getByLabel('Appearance').fill('Red cloak'); // both touch appearance
  await saved(player);
  await openSheetForm(tab2);
  await tab2.getByLabel('Appearance').fill('Blue cloak');
  await tab2.getByLabel('Temporary HP (optional)').fill('5'); // only tab 2 touches temp HP
  await saved(tab2);
  await expect(tab2.getByTestId('save-notice')).toContainText('Their appearance was kept');
  await openSheetForm(tab2);
  await expect(tab2.getByLabel('Appearance')).toHaveValue('Red cloak');
  await expect(tab2.getByLabel('Level')).toHaveValue('4');
  const row = await withTestDb(
    async (c) =>
      (
        await c.query<{ level: number; temp_hp: number; a: string }>(
          `SELECT level, temp_hp, sheet_data->'profile'->>'appearance' AS a FROM actors WHERE id = $1`,
          [actorId],
        )
      ).rows[0],
  );
  expect(row).toEqual({ level: 4, temp_hp: 5, a: 'Red cloak' });
  await tab2.close();

  // Awaiting review: read-only for the owner.
  await withTestDb((c) =>
    c.query(`UPDATE actors SET creation_status = 'pending_review' WHERE id = $1`, [actorId]),
  );
  await player.reload();
  await expect(player.getByTestId('character-status')).toHaveText('Awaiting Approval');
  await openSheetForm(player);
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'locked');
  await expect(player.getByLabel('Class or role')).toBeDisabled();
  await expect(player.getByLabel('Backstory & personality')).toBeDisabled();

  expect(errors).toEqual([]);
  await ctx.close();
});
