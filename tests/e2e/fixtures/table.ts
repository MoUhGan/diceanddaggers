import type { Page } from '@playwright/test';

/**
 * The DM's scene picker sits on the table's Map tab, in a "Scenes" fold that starts open only
 * while nothing is in play. Opens both if needed.
 */
export async function openSceneSwitcher(page: Page) {
  const tab = page.getByRole('tab', { name: 'Map' });
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  const fold = page.locator('details.fold', { has: page.getByTestId('scene-choice') });
  if ((await fold.getAttribute('open')) === null) await fold.locator('summary').click();
}

/** Opens the table's Map tab and one of its folds ("Add a token", "Layers", …) if closed. */
export async function openMapFold(page: Page, title: string) {
  const tab = page.getByRole('tab', { name: 'Map' });
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  const fold = page.locator('details.fold', {
    has: page.locator('summary', { hasText: title }),
  });
  if ((await fold.first().getAttribute('open')) === null) {
    await fold.first().locator('summary').first().click();
  }
}
