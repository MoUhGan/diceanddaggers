import { openSheetForm } from './fixtures/sheet';
import { confirmEmail } from './fixtures/confirm-email';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * T2.20 — bypasses that need a real browser: markup typed into a character sheet is shown as
 * text and never runs for the DM; a character from another campaign cannot be opened by a
 * guessed URL (directly or through one's own campaign).
 */

async function register(page: Page, name: string) {
  const email = `bp-${randomUUID()}@example.test`;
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

async function newCampaign(dm: Page, name: string) {
  return createCampaign(dm, name);
}

const SCRIPT = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';

test('markup in a sheet stays text for the DM; another campaign’s character cannot be opened', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  const dmEmail = await register(dm, `Bypass DM ${suffix}`);
  const campaignA = await newCampaign(dm, `Bypass A ${suffix}`);
  const campaignB = await newCampaign(dm, `Bypass B ${suffix}`);

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Bypass Player ${suffix}`);
  const secret = `Secret-${suffix}`;
  const otherId = await withTestDb(async (c) => {
    await seedMember(c, campaignA, await profileIdForEmail(c, email), 'player');
    // A character in campaign B, where the player is not a member.
    const r = await c.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', $3, 'draft') RETURNING id`,
      [campaignB, await profileIdForEmail(c, dmEmail), secret],
    );
    return r.rows[0]?.id ?? '';
  });
  const dialogs: string[] = [];
  for (const p of [dm, player])
    p.on('dialog', (d) => void d.dismiss().then(() => dialogs.push(d.message())));

  // The player types markup into their sheet.
  await player.goto(`/campaigns/${campaignA}/characters`);
  await player.getByRole('button', { name: 'New character' }).click();
  await player.getByLabel('Character name').fill('Wren');
  await player.getByRole('button', { name: 'Create character' }).click();
  await expect(player).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await player.goto(player.url().replace(/\/builder$/, ''));
  const sheetUrl = player.url();
  await openSheetForm(player);
  await player.getByLabel('Appearance').fill(SCRIPT);
  await expect(player.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 10_000,
  });

  // The DM opens it: shown as the exact text, nothing executed.
  await dm.goto(sheetUrl);
  await openSheetForm(dm);
  await expect(dm.getByLabel('Appearance')).toHaveValue(SCRIPT);
  await dm.waitForTimeout(500);
  expect(
    await dm.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
  ).toBeUndefined();
  expect(await dm.locator('img[src="x"]').count()).toBe(0);
  expect(dialogs).toEqual([]);

  // Guessed URLs to a character of a campaign the player is not in.
  for (const url of [
    `/campaigns/${campaignB}/characters/${otherId}`,
    `/campaigns/${campaignA}/characters/${otherId}`,
  ]) {
    await player.goto(url);
    await expect(player.getByRole('heading', { name: /not found/i })).toBeVisible();
    expect(await player.content(), url).not.toContain(secret);
  }
  await ctx.close();
});
