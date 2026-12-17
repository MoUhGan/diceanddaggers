import { openSheetForm } from './fixtures/sheet';
import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { latestLinkFor } from './mailpit';

/**
 * T2.18 — a brand-new invited player, from the invitation link to the live table.
 *
 * Normal run (part of `pnpm test:e2e`): one pass — invite → register → confirm email → join
 * → create a character → partial draft autosaves → close the browser → sign in again →
 * identical draft → finish → mark ready (review OFF) → choose it → lobby "ready" → table.
 *
 * Restart drill (opt-in, two Playwright runs = fresh API and web processes each time):
 *   $env:ONBOARD_PHASE='seed';   npx playwright test tests/e2e/onboarding.spec.ts
 *   (restart PostgreSQL)
 *   $env:ONBOARD_PHASE='resume'; npx playwright test tests/e2e/onboarding.spec.ts
 * The seed step stores the new account and draft in <VTT_DATA_ROOT>/drills/onboarding-e2e.json
 * (test database only; the password is a throwaway for a disposable test account).
 */

const PHASE = process.env.ONBOARD_PHASE;
const stateFile = join(process.env.VTT_DATA_ROOT ?? 'C:/vtt-data', 'drills', 'onboarding-e2e.json');

type Seeded = { email: string; password: string; campaignId: string; sheetPath: string };

const DRAFT = {
  'Class or role': 'Ranger',
  'Species (optional)': 'Elf',
  Level: '3',
  Strength: '10',
  Dexterity: '16',
  Constitution: '12',
  Intelligence: '11',
  Wisdom: '14',
  Charisma: '8',
  'Maximum HP': '24',
  'Current HP': '24',
  'Backstory & personality': 'Raised by wolves in the Old Wood.',
} as const;

async function register(page: Page, name: string, path: string) {
  const email = `ob-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto(path);
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  return { email, password };
}

async function signIn(page: Page, s: Seeded) {
  await page.goto(`/login?next=${encodeURIComponent(s.sheetPath)}`);
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill(s.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`${s.sheetPath}$`));
}

/** DM invites; a fresh person joins through the link and leaves a partial, autosaved draft. */
async function seed(browser: Browser, dm: Page): Promise<Seeded> {
  const tag = randomUUID().slice(0, 6);
  await register(dm, `Onboard DM ${tag}`, '/register');
  await expect(dm).toHaveURL(/:\d+\/$/);
  const campaignId = await createCampaign(dm, `Onboarding ${tag}`);
  await dm.getByRole('button', { name: 'Invite players' }).click();
  const invites = dm.getByRole('region', { name: 'Invitations' });
  await invites.getByLabel('Join as').selectOption('player');
  await invites.getByRole('button', { name: 'Create invitation link' }).click();
  const link = await invites.getByLabel('Invitation link', { exact: true }).inputValue();

  const ctx = await browser.newContext();
  const guest = await ctx.newPage();
  await guest.goto(link);
  await expect(guest.getByTestId('join-signed-out')).toBeVisible();
  await guest.getByRole('link', { name: 'Create an account' }).click();
  await expect(guest).toHaveURL(/\/register\?next=/);
  const url = new URL(guest.url());
  const who = await register(guest, `Newcomer ${tag}`, url.pathname + url.search);
  await expect(guest).toHaveURL(/\/join$/);
  await guest.goto(await latestLinkFor(who.email, 'Confirm your Dice & Daggers email'));
  await guest.getByRole('link', { name: 'carry on' }).click();
  await guest.getByRole('button', { name: 'Join campaign' }).click();
  await expect(guest.getByTestId('join-done')).toContainText('as Player');

  // Straight to the character form, not the map.
  await guest.getByRole('link', { name: 'Create your character' }).click();
  await guest.getByRole('button', { name: 'New character' }).click();
  await guest.getByLabel('Character name').fill('Wren');
  await guest.getByRole('button', { name: 'Create character' }).click();
  await expect(guest).toHaveURL(/\/characters\/[0-9a-f-]{36}\/builder$/);
  await guest.goto(guest.url().replace(/\/builder$/, ''));
  const sheetPath = new URL(guest.url()).pathname;
  await openSheetForm(guest);
  for (const [label, value] of Object.entries(DRAFT)) {
    await guest.locator('#sheet-details-form').getByLabel(label, { exact: true }).fill(value);
  }
  await expect(guest.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 10_000,
  });
  await expect(guest.getByTestId('missing-fields')).toContainText('Armor Class');
  await ctx.close(); // the whole browser goes away
  return { ...who, campaignId, sheetPath };
}

/** Sign in fresh: the draft is exactly as left. */
async function checkDraft(page: Page, s: Seeded) {
  await signIn(page, s);
  await expect(page.getByTestId('character-name')).toHaveText('Wren');
  await expect(page.getByTestId('character-status')).toHaveText('Draft');
  for (const [label, value] of Object.entries(DRAFT)) {
    await openSheetForm(page);
    await expect(
      page.locator('#sheet-details-form').getByLabel(label, { exact: true }),
      label,
    ).toHaveValue(value);
  }
  await expect(page.getByTestId('missing-fields')).toContainText('Armor Class');
}

/** Finish, mark ready, choose it, and reach the live table. */
async function finish(page: Page, s: Seeded) {
  await openSheetForm(page);
  await page.getByLabel('Armor Class').fill('15');
  await page.getByLabel('Walking speed').fill('35');
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByTestId('character-status')).toHaveText('Ready');

  await page.goto(`/campaigns/${s.campaignId}/lobby`);
  await expect(page.getByTestId('lobby-you')).toContainText('Choose which of your characters');
  await page.getByRole('link', { name: 'Choose a character' }).click();
  await page.getByRole('button', { name: 'Play Wren' }).click();
  await page.goto(`/campaigns/${s.campaignId}/lobby`);
  await expect(page.getByTestId('lobby-you-status')).toHaveText('You are ready to play.');
  await page.getByRole('link', { name: 'Join the table' }).click();
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await expect(page.getByTestId('live-not-ready')).toHaveCount(0);
}

test('new invited player: join → draft → leave → return → finish → ready → table', async ({
  page: dm,
  browser,
}) => {
  test.skip(PHASE !== undefined, 'restart drill mode');
  test.setTimeout(120_000);
  const errors: string[] = [];
  const s = await seed(browser, dm);
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  player.on('pageerror', (e) => errors.push(e.message));
  await checkDraft(player, s);
  await finish(player, s);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('restart drill — seed', async ({ page: dm, browser }) => {
  test.skip(PHASE !== 'seed', 'only with ONBOARD_PHASE=seed');
  test.setTimeout(120_000);
  const s = await seed(browser, dm);
  mkdirSync(join(stateFile, '..'), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(s, null, 2));
});

test('restart drill — resume after API and PostgreSQL restarts', async ({ page }) => {
  test.skip(PHASE !== 'resume', 'only with ONBOARD_PHASE=resume');
  test.setTimeout(120_000);
  const s = JSON.parse(readFileSync(stateFile, 'utf8')) as Seeded;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await checkDraft(page, s);
  await finish(page, s);
  expect(errors).toEqual([]);
});
