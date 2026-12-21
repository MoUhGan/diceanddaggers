import { expect, type Page } from '@playwright/test';
import { confirmEmail } from './confirm-email';
import { withTestDb } from './db';

/**
 * Create a campaign as the signed-in DM, the way the app does it now (owner request
 * 2026-11-24): New campaign asks only how to start the story, creates a draft called
 * "New campaign" and opens the Story page. Specs about other features just need a named
 * campaign, so this takes the "Write it myself" path, names the draft in the test database
 * (an unnamed, untouched draft is tidied away after a minute), and opens the campaign home.
 */
export async function createCampaign(page: Page, name: string): Promise<string> {
  // Creating a campaign needs a confirmed email (owner request 2026-12-17).
  await confirmEmail(page);
  await page.goto('/campaigns/new');
  await page.getByRole('button', { name: /^Write it myself/ }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/story/);
  const id = /\/campaigns\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
  await withTestDb((c) => c.query(`UPDATE campaigns SET name = $2 WHERE id = $1`, [id, name]));
  await page.goto(`/campaigns/${id}`);
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/story$`));
  return id;
}
