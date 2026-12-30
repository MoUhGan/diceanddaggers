import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createCampaign } from './fixtures/campaign';
import { confirmEmail } from './fixtures/confirm-email';
import { makePlayable, profileIdForEmail, seedMember, withTestDb } from './fixtures/db';

/**
 * Attacks show their dice (owner request 2026-12-30): the buttons say what is rolled, and the
 * roll screen what it is for. The DM is told the number to beat; a player is not, because it
 * gives away the creature's Armor Class.
 */
const BUILD = {
  ruleset: 'srd-5.2.1',
  classId: 'barbarian',
  classSkills: ['perception', 'nature'],
  classEquipment: 'A',
  backgroundId: 'soldier',
  abilityBonus: { mode: 'two-one', plus2: 'str', plus1: 'con' },
  backgroundEquipment: 'A',
  speciesId: 'human',
  size: 'medium',
  speciesSkill: 'survival',
  speciesFeat: 'alert',
  abilityMethod: 'standard',
  baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  languages: ['Dwarvish', 'Orc'],
};

async function register(page: Page, name: string) {
  const email = `ad-${randomUUID()}@example.test`;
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

/** Pick an attack (its button shows both rolls) and a target; returns the roll screen. */
async function aim(page: Page, attack: string, damage: string, target: string) {
  const button = page.locator('.action-chip', { hasText: attack }).first();
  await expect(button).toContainText(/d20\+\d+to hit/);
  await expect(button).toContainText(damage);
  await button.click();
  await page.locator('.target-chip', { hasText: target }).click();
  const screen = page.locator('.dice-armed');
  await expect(screen).toContainText(`at ${target}`);
  return screen;
}

test('attack dice: the DM sees the number to beat, the player does not', async ({
  page: dm,
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = randomUUID().slice(0, 6);
  await register(dm, `Dice DM ${suffix}`);
  const campaignId = await createCampaign(dm, `Dice ${suffix}`);
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  const email = await register(player, `Dice Player ${suffix}`);
  await withTestDb(async (c) => {
    const pid = await profileIdForEmail(c, email);
    await seedMember(c, campaignId, pid, 'player');
    const actorId = await makePlayable(c, campaignId, pid);
    await c.query(
      `UPDATE actors SET sheet_data = jsonb_build_object('build', $2::jsonb) WHERE id = $1`,
      [actorId, JSON.stringify(BUILD)],
    );
    const enc = (
      await c.query<{ id: string }>(
        'INSERT INTO combat_encounters (campaign_id) VALUES ($1) RETURNING id',
        [campaignId],
      )
    ).rows[0]?.id;
    const pc = (
      await c.query<{ id: string }>(
        `INSERT INTO combatants (encounter_id, campaign_id, actor_id, name, initiative)
         VALUES ($1, $2, $3, 'Adventurer', 20) RETURNING id`,
        [enc, campaignId, actorId],
      )
    ).rows[0]?.id;
    await c.query(
      `INSERT INTO combatants (encounter_id, campaign_id, name, initiative, hp_current, hp_max, stat_block)
       VALUES ($1, $2, 'Goblin Warrior', 5, 10, 10, 'Goblin Warrior'),
              ($1, $2, 'Bandit', 4, 11, 11, 'Bandit')`,
      [enc, campaignId],
    );
    await c.query('UPDATE combat_encounters SET active_combatant_id = $2 WHERE id = $1', [enc, pc]);
  });

  // The player: what to hope for, never the goblin's Armor Class (15).
  await player.goto(`/campaigns/${campaignId}/play`);
  const screen = await aim(player, 'Handaxe', 'Slashing', 'Goblin Warrior');
  await expect(screen).toContainText('Roll high to hit!');
  await expect(screen).not.toContainText(/or higher|AC/);
  // The dice are clicked on the canvas; this button is the keyboard's way.
  await screen.getByRole('button', { name: /^Roll the dice/ }).press('Enter');
  await expect(player.locator('body')).toContainText(
    'Adventurer attacks Goblin Warrior with Handaxe',
    { timeout: 20_000 },
  );
  expect(await player.locator('body').innerText()).not.toMatch(/AC 15/);

  // The DM, on the goblin's turn: the number to roll.
  await withTestDb((c) =>
    c.query(
      `UPDATE combat_encounters e SET active_combatant_id = c.id
         FROM combatants c WHERE c.encounter_id = e.id AND e.campaign_id = $1 AND c.name = 'Goblin Warrior'`,
      [campaignId],
    ),
  );
  await dm.goto(`/campaigns/${campaignId}/play`);
  const dmScreen = await aim(dm, 'Scimitar', 'Slashing', 'Bandit');
  // Bandit AC 12, Scimitar +4.
  await expect(dmScreen).toContainText('Roll 8 or higher on the d20 to hit');
  await ctx.close();
});
