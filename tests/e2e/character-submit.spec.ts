import { openSheetForm } from './fixtures/sheet';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.10 — Mark ready / Submit for review. The button stays disabled until the ready check
 * is complete; an edit typed right before clicking is saved first; with approval OFF the
 * character becomes Ready and stays editable, with approval ON it waits for the DM and is
 * read-only for its player.
 */

async function register(page: Page, name: string) {
  const email = `sb-${randomUUID()}@example.test`;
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

async function newCharacter(p: Page, campaignId: string, name: string) {
  await p.goto(`/campaigns/${campaignId}/characters`);
  await p.getByRole('button', { name: 'New character' }).click();
  await p.getByLabel('Character name').fill(name);
  await p.getByRole('button', { name: 'Create character' }).click();
  await expect(p).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await p.goto(p.url().replace(/\/builder$/, ''));
  return p.url().split('/').pop() ?? '';
}

/** Everything the default ready check needs except walking speed. */
async function fillAlmost(p: Page) {
  await openSheetForm(p);
  await p.getByLabel('Class or role').fill('Ranger');
  await p.getByLabel('Level').fill('3');
  for (const [label, v] of [
    ['Strength', '10'],
    ['Dexterity', '16'],
    ['Constitution', '12'],
    ['Intelligence', '11'],
    ['Wisdom', '14'],
    ['Charisma', '8'],
  ] as const) {
    await openSheetForm(p);
    await p.locator('#sheet-details-form').getByLabel(label, { exact: true }).fill(v);
  }
  await p.getByLabel('Maximum HP').fill('24');
  await p.getByLabel('Current HP').fill('24');
  await p.getByLabel('Armor Class').fill('15');
}

const statusOf = (actorId: string) =>
  withTestDb(async (c) => {
    const r = await c.query<{ s: string; walk: number | null }>(
      `SELECT creation_status AS s, (speed->>'walk')::int AS walk FROM actors WHERE id = $1`,
      [actorId],
    );
    return r.rows[0];
  });

test('mark ready (approval off) and submit for review (approval on)', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Submit DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Submit ${suffix}`);

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Submit Player ${suffix}`);
  await withTestDb(async (c) =>
    seedMember(c, campaignId, await profileIdForEmail(c, email), 'player'),
  );
  const errors: string[] = [];
  player.on('pageerror', (e) => errors.push(e.message));

  // Approval OFF (the default): "Mark ready".
  const wren = await newCharacter(player, campaignId, 'Wren');
  const mark = player.getByRole('button', { name: 'Mark ready' });
  await expect(mark).toBeDisabled();
  await fillAlmost(player);
  await expect(player.getByTestId('missing-fields')).toContainText('Walking speed');
  await expect(mark).toBeDisabled();
  // The last field, then click at once: it is saved before the server validates.
  await player.getByLabel('Walking speed').fill('35');
  await expect(mark).toBeEnabled();
  await mark.click();
  await expect(player.getByTestId('character-status')).toHaveText('Ready');
  await expect(mark).toHaveCount(0);
  await openSheetForm(player);
  await expect(player.getByLabel('Class or role')).toBeEnabled(); // still editable
  expect(await statusOf(wren)).toEqual({ s: 'ready', walk: 35 });
  await player.reload();
  await expect(player.getByTestId('character-status')).toHaveText('Ready');

  // Approval ON: "Submit for DM review" → Awaiting Approval, read-only for the player.
  await withTestDb((c) =>
    c.query(
      `UPDATE campaigns SET settings = jsonb_set(settings, '{characters,approvalRequired}', 'true') WHERE id = $1`,
      [campaignId],
    ),
  );
  const finch = await newCharacter(player, campaignId, 'Finch');
  await fillAlmost(player);
  await player.getByLabel('Walking speed').fill('30');
  await player.getByRole('button', { name: 'Submit for DM review' }).click();
  await expect(player.getByTestId('character-status')).toHaveText('Awaiting Approval');
  await openSheetForm(player);
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'locked');
  await expect(player.getByLabel('Class or role')).toBeDisabled();
  expect(await statusOf(finch)).toEqual({ s: 'pending_review', walk: 30 });

  // The campaign home reflects it.
  await player.goto(`/campaigns/${campaignId}`);
  await expect(player.getByTestId('your-character')).toBeVisible();

  expect(errors).toEqual([]);
  await ctx.close();
});
