import type { Page } from '@playwright/test';

/**
 * The sheet's long form sits on the Edit tab behind "Edit details" (owner request 2026-11-24).
 * Opens it if it is closed; does nothing when it is already open.
 */
export async function openSheetForm(page: Page) {
  const tab = page.getByRole('tab', { name: 'Edit', exact: true });
  const open = page.getByRole('button', { name: 'Edit details' });
  const done = page.getByRole('button', { name: 'Done editing' });
  await tab.or(open).or(done).first().waitFor();
  if ((await tab.isVisible()) && (await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
  }
  await open.or(done).first().waitFor();
  if (await open.isVisible()) await open.click();
  await done.waitFor();
}
