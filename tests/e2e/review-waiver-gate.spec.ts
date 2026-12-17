import { openSheetForm } from './fixtures/sheet';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.19 — review and waivers decide who reaches the table, three browsers (DM, co-DM with
 * the review grant, player), approval ON:
 * 1. a submitted (pending) character is kept out of the table;
 * 2. the CO-DM requests changes — still out; the player fixes and resubmits; the DM
 *    approves the revision — now in;
 * 3. a waiver is SCOPED: issued for one unfinished character it admits that one, not
 *    another unfinished character; revoking it shuts the table again, live.
 */

async function register(page: Page, name: string) {
  const email = `rw-${randomUUID()}@example.test`;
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
 * The player moves around by clicking the app's own links, like a person does: a full page
 * load fetches a new game token, and those are limited to 30 a minute per account
 * (API_CONTRACTS §4.2), so a test that reloads constantly is not realistic.
 */
async function home(p: Page, campaignName: string) {
  // Already inside the campaign: open its home page (one page load).
  const inside = /\/campaigns\/([0-9a-f-]{36})/.exec(p.url());
  if (inside && !p.url().endsWith(`/campaigns/${inside[1]}`)) {
    await p.goto(`/campaigns/${inside[1]}`);
    await expect(p.getByTestId('campaign-title')).toHaveText(campaignName);
    return;
  }
  // Let the current page finish loading onto a known landmark before deciding anything.
  await expect(
    p
      .getByTestId('campaign-title')
      .or(p.getByTestId('live-not-ready'))
      .or(p.getByTestId('character-sheet'))
      .or(p.getByRole('link', { name: 'Back to the campaign' }))
      .or(p.getByRole('heading', { name: 'Characters', exact: true }))
      .first(),
  ).toBeVisible({ timeout: 10_000 });
  if (await p.getByTestId('campaign-title').count()) return; // already there
  if (await p.getByTestId('live-not-ready').count()) {
    await p.getByRole('link', { name: 'See what is missing' }).click();
    await expect(p.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  }
  if (await p.getByTestId('character-sheet').count()) {
    // No breadcrumb trail any more (owner request 2026-11-24): go back to the list directly.
    await p.goto(p.url().replace(/\/characters\/[^/?#]+.*$/, '/characters'));
    await expect(p.getByRole('heading', { name: /^Characters in / })).toBeVisible();
  }
  const back = p.getByRole('link', { name: 'Back to the campaign' });
  if (await back.count()) await back.click();
  else await p.getByRole('link', { name: campaignName, exact: true }).first().click();
  await expect(p.getByTestId('campaign-title')).toHaveText(campaignName);
}
async function go(p: Page, campaignName: string, section: 'Characters' | 'Table') {
  await home(p, campaignName);
  await p.getByRole('button', { name: 'Menu' }).click();
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: section }).click();
}

async function create(p: Page, campaignName: string, name: string): Promise<string> {
  await go(p, campaignName, 'Characters');
  await p.getByRole('button', { name: 'New character' }).click();
  await p.getByLabel('Character name').fill(name);
  await p.getByRole('button', { name: 'Create character' }).click();
  await expect(p).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await p.goto(p.url().replace(/\/builder$/, ''));
  return p.url();
}

async function complete(p: Page, strength: string) {
  await openSheetForm(p);
  await p.getByLabel('Class or role').fill('Ranger');
  await p.getByLabel('Level').fill('3');
  for (const label of ['Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma']) {
    await p.locator('#sheet-details-form').getByLabel(label, { exact: true }).fill('12');
  }
  await p.locator('#sheet-details-form').getByLabel('Strength', { exact: true }).fill(strength);
  await p.getByLabel('Maximum HP').fill('20');
  await p.getByLabel('Current HP').fill('20');
  await p.getByLabel('Armor Class').fill('14');
  await p.getByLabel('Walking speed').fill('30');
}

async function choose(p: Page, campaignName: string, name: string) {
  await go(p, campaignName, 'Characters');
  await p.getByRole('button', { name: `Play ${name}` }).click();
  await expect(
    p.getByTestId('my-characters').locator('li', { hasText: name }).first(),
  ).toContainText('Playing');
}

/** Open the table through the app and report whether the player got in. */
async function atTable(p: Page, campaignName: string): Promise<'in' | 'out'> {
  await go(p, campaignName, 'Table');
  const out = p.getByTestId('live-not-ready');
  const live = p.locator('[data-testid="live-status"][data-status="live"]');
  await expect(out.or(live)).toBeVisible({ timeout: 10_000 });
  return (await out.count()) > 0 ? 'out' : 'in';
}

test('approval and waivers decide who reaches the table', async ({ page: dm, browser }) => {
  test.setTimeout(150_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `RW DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Review gate ${suffix}`);

  const pctx = await browser.newContext();
  const player = await pctx.newPage();
  const playerName = `RW Player ${suffix}`;
  const pEmail = await register(player, playerName);
  const cctx = await browser.newContext();
  const coDm = await cctx.newPage();
  const cEmail = await register(coDm, `RW CoDM ${suffix}`);
  await withTestDb(async (c) => {
    await seedMember(c, campaignId, await profileIdForEmail(c, pEmail), 'player');
    const co = await profileIdForEmail(c, cEmail);
    await seedMember(c, campaignId, co, 'co_dm');
    await c.query(
      `UPDATE campaign_members SET permissions = $3 WHERE campaign_id = $1 AND profile_id = $2`,
      [campaignId, co, JSON.stringify({ schemaVersion: 1, grants: { 'characters.review': true } })],
    );
    await c.query(
      `UPDATE campaigns SET settings = jsonb_set(jsonb_set(settings,
         '{characters,approvalRequired}', 'true'), '{characters,allowTemporaryIncompleteOverride}', 'true')
       WHERE id = $1`,
      [campaignId],
    );
  });
  const errors: string[] = [];
  for (const p of [dm, coDm, player]) p.on('pageerror', (e) => errors.push(e.message));
  const campaignName = `Review gate ${suffix}`;
  await player.goto(`/campaigns/${campaignId}`); // the only hard load for the player

  // 1. Submitted for review and chosen: still kept out of the table.
  const wrenUrl = await create(player, campaignName, 'Wren');
  await complete(player, '18');
  await player.getByRole('button', { name: 'Submit for DM review' }).click();
  await expect(player.getByTestId('character-status')).toHaveText('Awaiting Approval');
  await choose(player, campaignName, 'Wren');
  expect(await atTable(player, campaignName)).toBe('out');

  // 2a. The co-DM (review grant) asks for changes: still out.
  await coDm.goto(`/campaigns/${campaignId}/characters`);
  await coDm.getByTestId('review-queue').getByRole('link', { name: 'Wren' }).click();
  await openSheetForm(coDm);
  const panel = coDm.getByTestId('review-panel');
  await panel.getByLabel('Note to the player (optional)').fill('Strength 18 is too high.');
  await panel.getByRole('button', { name: 'Request changes' }).click();
  await expect(coDm.getByTestId('character-status')).toHaveText('Changes Requested');
  expect(await atTable(player, campaignName)).toBe('out');

  // 2b. The player fixes it and resubmits; the DM approves the revision: in.
  await go(player, campaignName, 'Characters');
  await player.getByTestId('my-characters').getByRole('link', { name: 'Wren' }).click();
  await expect(player).toHaveURL(wrenUrl);
  await expect(player.getByTestId('review-note')).toContainText('Strength 18 is too high.');
  await openSheetForm(player);
  await player.locator('#sheet-details-form').getByLabel('Strength', { exact: true }).fill('14');
  await player.getByRole('button', { name: 'Submit for DM review' }).click();
  await expect(player.getByTestId('character-status')).toHaveText('Awaiting Approval');
  await dm.goto(wrenUrl);
  await openSheetForm(dm);
  await expect(
    dm.locator('#sheet-details-form').getByLabel('Strength', { exact: true }),
  ).toHaveValue('14');
  await dm.getByTestId('review-panel').getByRole('button', { name: 'Approve' }).click();
  await expect(dm.getByTestId('character-status')).toHaveText('Approved');
  expect(await atTable(player, campaignName)).toBe('in');

  // 3. A waiver for ONE unfinished character (Sketch) — not for another (Doodle).
  const sketchUrl = await create(player, campaignName, 'Sketch');
  await create(player, campaignName, 'Doodle');
  await dm.goto(sketchUrl);
  await openSheetForm(dm);
  const waiver = dm.getByTestId('waiver-panel');
  await waiver.getByLabel('Reason').fill('Joining mid-session');
  await waiver.getByRole('button', { name: `Allow ${playerName} to play` }).click();
  await expect(waiver.getByTestId('active-waivers')).toContainText('this character');

  await choose(player, campaignName, 'Doodle');
  expect(await atTable(player, campaignName)).toBe('out'); // the waiver does not cover Doodle
  await choose(player, campaignName, 'Sketch');
  expect(await atTable(player, campaignName)).toBe('in'); // it covers Sketch

  // Revoking it shuts the open table, live.
  await waiver.getByRole('button', { name: 'Revoke' }).click();
  await expect(player.getByTestId('live-not-ready')).toBeVisible({ timeout: 10_000 });

  expect(errors).toEqual([]);
  await pctx.close();
  await cctx.close();
});
