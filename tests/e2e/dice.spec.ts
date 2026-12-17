import { createCampaign } from './fixtures/campaign';
import { confirmEmail } from './fixtures/confirm-email';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * MVP-1 — dice at the table: a player's public roll appears live for the DM; the DM's
 * "only me" roll never reaches the player; the log survives a reload.
 */

async function register(page: Page, name: string) {
  const email = `dice-${randomUUID()}@example.test`;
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

/** The Dice tab, with "Type a roll" open and the on-screen dice off. */
async function openTypedRoll(p: Page) {
  await p.getByRole('tab', { name: /^Dice/ }).click();
  const box = p.locator('details.tray-advanced');
  if ((await box.getAttribute('open')) === null) await box.locator('summary').click();
  // Without the on-screen dice a roll goes straight to the server (no die to click).
  await p.getByLabel('Show dice rolling on screen').uncheck();
}

test('roll dice: public rolls are shared live, private ones stay private, the log persists', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Dice DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Dice ${suffix}`);

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Dice Player ${suffix}`);
  await withTestDb(async (c) => {
    const pid = await profileIdForEmail(c, email);
    await seedMember(c, campaignId, pid, 'player');
    await c.query(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Rowan', 'ready')`,
      [campaignId, pid],
    );
    await makePlayable(c, campaignId, pid);
  });

  await dm.goto(`/campaigns/${campaignId}/play`);
  await player.goto(`/campaigns/${campaignId}/play`);
  await expect(player.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(dm.getByTestId('live-status')).toHaveAttribute('data-status', 'live');

  // The player rolls an attack for everyone.
  await openTypedRoll(player);
  await openTypedRoll(dm);
  await player.getByLabel('What the roll is for').fill('Longbow');
  await player.getByTestId('dice-expression').fill('1d20+4');
  await player.getByTestId('dice-roll').click();
  const dmLog = dm.getByTestId('roll-log');
  await expect(dmLog.locator('li', { hasText: 'Longbow' })).toHaveCount(1);
  const shown = Number(
    await dmLog.locator('li', { hasText: 'Longbow' }).getByTestId('roll-total').innerText(),
  );
  expect(shown).toBeGreaterThanOrEqual(5);
  expect(shown).toBeLessThanOrEqual(24);

  // The DM rolls secretly; the player never sees it.
  await dm.getByLabel('What the roll is for').fill('Ambush check');
  await dm.getByTestId('dice-mode').selectOption('self_only');
  await dm.getByTestId('dice-expression').fill('1d100');
  await dm.getByTestId('dice-roll').click();
  await expect(dmLog.locator('li', { hasText: 'Ambush check' })).toHaveCount(1);
  await player.waitForTimeout(500);
  await expect(player.getByTestId('roll-log')).not.toContainText('Ambush check');

  // Bad input gets a readable message.
  await player.getByTestId('dice-expression').fill('1d7');
  await player.getByTestId('dice-roll').click();
  await expect(player.getByTestId('dice-error')).toContainText('d7 is not supported');

  // After a reload the log is still there, with the same total, and still private.
  await player.reload();
  await player.getByRole('tab', { name: /^Dice/ }).click();
  const again = player.getByTestId('roll-log').locator('li', { hasText: 'Longbow' });
  await expect(again.getByTestId('roll-total')).toHaveText(String(shown));
  await expect(player.getByTestId('roll-log')).not.toContainText('Ambush check');
  await ctx.close();
});
