import { openSheetForm } from './fixtures/sheet';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.11 — the DM review loop, two browsers. With approval on, a player submits; the DM finds
 * it in "Waiting for your review", asks for changes with a note; the player sees the note,
 * fixes and resubmits; the DM approves. A second character is rejected and becomes
 * read-only for its player.
 */

async function register(page: Page, name: string) {
  const email = `rv-${randomUUID()}@example.test`;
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

async function completeAndSubmit(p: Page, campaignId: string, name: string) {
  await p.goto(`/campaigns/${campaignId}/characters`);
  await p.getByRole('button', { name: 'New character' }).click();
  await p.getByLabel('Character name').fill(name);
  await p.getByRole('button', { name: 'Create character' }).click();
  await expect(p).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await p.goto(p.url().replace(/\/builder$/, ''));
  await openSheetForm(p);
  await p.getByLabel('Class or role').fill('Ranger');
  await p.getByLabel('Level').fill('3');
  for (const label of [
    'Strength',
    'Dexterity',
    'Constitution',
    'Intelligence',
    'Wisdom',
    'Charisma',
  ]) {
    await openSheetForm(p);
    await p.locator('#sheet-details-form').getByLabel(label, { exact: true }).fill('12');
  }
  await p.getByLabel('Maximum HP').fill('20');
  await p.getByLabel('Current HP').fill('20');
  await p.getByLabel('Armor Class').fill('14');
  await p.getByLabel('Walking speed').fill('30');
  await p.getByRole('button', { name: 'Submit for DM review' }).click();
  await expect(p.getByTestId('character-status')).toHaveText('Awaiting Approval');
  return p.url();
}

test('request changes → fix → resubmit → approve; and a rejection', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Review DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Review ${suffix}`);
  await withTestDb((c) =>
    c.query(
      `UPDATE campaigns SET settings = jsonb_set(settings, '{characters,approvalRequired}', 'true') WHERE id = $1`,
      [campaignId],
    ),
  );

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const playerName = `Review Player ${suffix}`;
  const email = await register(player, playerName);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, email), 'player'),
  );
  const errors: string[] = [];
  for (const p of [dm, player]) p.on('pageerror', (e) => errors.push(e.message));

  const wrenUrl = await completeAndSubmit(player, campaignId, 'Wren');

  // The DM finds it waiting and asks for changes.
  await dm.goto(`/campaigns/${campaignId}/characters`);
  await expect(dm.getByTestId('review-queue')).toContainText('Wren');
  await expect(dm.getByTestId('review-queue')).toContainText(playerName);
  await dm.getByTestId('review-queue').getByRole('link', { name: 'Wren' }).click();
  await openSheetForm(dm);
  const panel = dm.getByTestId('review-panel');
  await panel.getByLabel('Note to the player (optional)').fill('Please lower Strength to 8.');
  await panel.getByRole('button', { name: 'Request changes' }).click();
  await expect(dm.getByTestId('character-status')).toHaveText('Changes Requested');
  await expect(dm.getByTestId('review-panel')).toHaveCount(0);

  // The player sees the note, fixes and resubmits.
  await player.goto(wrenUrl);
  await expect(player.getByTestId('character-status')).toHaveText('Changes Requested');
  await expect(player.getByTestId('review-note')).toContainText('Please lower Strength to 8.');
  await openSheetForm(player);
  await player.locator('#sheet-details-form').getByLabel('Strength', { exact: true }).fill('8');
  await player.getByRole('button', { name: 'Submit for DM review' }).click();
  await expect(player.getByTestId('character-status')).toHaveText('Awaiting Approval');

  // The DM approves.
  await dm.reload();
  await openSheetForm(dm);
  await expect(
    dm.locator('#sheet-details-form').getByLabel('Strength', { exact: true }),
  ).toHaveValue('8');
  await dm.getByTestId('review-panel').getByRole('button', { name: 'Approve' }).click();
  await expect(dm.getByTestId('character-status')).toHaveText('Approved');
  await player.reload();
  await expect(player.getByTestId('character-status')).toHaveText('Approved');
  await expect(player.getByTestId('review-note')).toHaveCount(0); // approved without a note
  await dm.goto(`/campaigns/${campaignId}/characters`);
  await expect(dm.getByTestId('review-queue-empty')).toBeVisible();

  // A second character is rejected (with a confirmation step) and becomes read-only.
  const finchUrl = await completeAndSubmit(player, campaignId, 'Finch');
  await dm.goto(finchUrl);
  await openSheetForm(dm);
  const p2 = dm.getByTestId('review-panel');
  await p2.getByLabel('Note to the player (optional)').fill('This one does not fit the story.');
  await p2.getByRole('button', { name: 'Reject…' }).click();
  await p2.getByRole('button', { name: 'Confirm reject' }).click();
  await expect(dm.getByTestId('character-status')).toHaveText('Rejected');
  await player.goto(finchUrl);
  await expect(player.getByTestId('character-status')).toHaveText('Rejected');
  await openSheetForm(player); // the note sits on the Edit tab
  await expect(player.getByTestId('review-note')).toContainText('does not fit the story');
  await openSheetForm(player);
  await expect(player.getByLabel('Class or role')).toBeDisabled();

  expect(errors).toEqual([]);
  await ctx.close();
});
