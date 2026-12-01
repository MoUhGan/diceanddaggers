import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';
import { solidPng } from './fixtures/png';

/** T2.27 — DM scene library in a real browser: upload, preview, grid, archive. */
async function register(page: Page, name: string) {
  const email = `sc-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  return email;
}

async function campaignWithScenesPage(page: Page): Promise<string> {
  await register(page, 'Map Maker');
  await page.goto('/campaigns/new');
  await page.getByLabel('Campaign name').fill(`Maps ${randomUUID().slice(0, 6)}`);
  await page.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop() ?? '';
  await page.getByRole('button', { name: 'Menu' }).click();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Scenes' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${id}/scenes$`));
  return id;
}

test('DM uploads a map, sees it with the grid, adjusts the grid, archives and restores', async ({
  page,
}) => {
  await campaignWithScenesPage(page);
  await expect(page.getByTestId('scenes-empty')).toBeVisible();
  await expect(page.getByTestId('spoiler-notice')).toContainText('whole image');

  if (!(await page.getByLabel('Scene name').isVisible())) {
    await page.getByRole('button', { name: '✚ New scene' }).first().click();
  }

  await page.getByLabel('Scene name').fill('Goblin Cave');
  await page
    .getByLabel(/Map image/)
    .setInputFiles({ name: 'goblin cave.png', mimeType: 'image/png', buffer: solidPng(320, 240) });
  await page.getByRole('button', { name: 'Create scene' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'created' })).toHaveText(
    'Scene “Goblin Cave” created.',
  );

  const card = page.getByTestId('scene-card').filter({ hasText: 'Goblin Cave' });
  await expect(card).toContainText('320×240 px');
  await expect(card.getByTestId('scene-grid')).toHaveText('50 px cells · 5 ft');
  // The private map loaded through a short-lived authorized URL.
  await expect(card.locator('svg image')).toHaveCount(1);
  const href = await card.locator('svg image').getAttribute('href');
  expect(href).toMatch(/X-Amz-Expires=60/);

  await card.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Goblin Cave' });
  await dialog.getByLabel('Cell size (px)').fill('40');
  await dialog.getByLabel('Offset X').fill('5');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Scene saved' })).toBeVisible();
  await page.reload();
  await expect(
    page.getByTestId('scene-card').filter({ hasText: 'Goblin Cave' }).getByTestId('scene-grid'),
  ).toHaveText('40 px cells · 5 ft');

  await page
    .getByTestId('scene-card')
    .filter({ hasText: 'Goblin Cave' })
    .getByRole('button', { name: 'Archive' })
    .click();
  await expect(page.getByTestId('archived-scene')).toContainText('Goblin Cave');
  await page.getByTestId('archived-scene').getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByTestId('scene-card').filter({ hasText: 'Goblin Cave' })).toBeVisible();
});

test('a blank-grid scene needs no image; a disguised file is refused with a clear message', async ({
  page,
}) => {
  await campaignWithScenesPage(page);
  if (!(await page.getByLabel('Scene name').isVisible())) {
    await page.getByRole('button', { name: '✚ New scene' }).first().click();
  }
  await page.getByLabel('Scene name').fill('Open Field');
  await page.getByLabel('Width (px)').fill('900');
  await page.getByLabel('Height (px)').fill('600');
  await page.getByRole('button', { name: 'Create scene' }).click();
  await expect(page.getByTestId('scene-card').filter({ hasText: 'Open Field' })).toContainText(
    '900×600 px',
  );

  if (!(await page.getByLabel('Scene name').isVisible())) {
    await page.getByRole('button', { name: '✚ New scene' }).first().click();
  }

  await page.getByLabel('Scene name').fill('Trap');
  await page.getByLabel(/Map image/).setInputFiles({
    name: 'map.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<html><script>alert(1)</script></html>'),
  });
  await page.getByRole('button', { name: 'Create scene' }).click();
  await expect(page.locator('p.alert')).toHaveText('The file is not a PNG, JPEG or WebP image.');
  await expect(page.getByTestId('scene-card').filter({ hasText: 'Trap' })).toHaveCount(0);
});

test('players get no Scenes link, and the page tells them it is for the DM', async ({
  page,
  browser,
}) => {
  const id = await campaignWithScenesPage(page);
  const context = await browser.newContext();
  const player = await context.newPage();
  const email = await register(player, 'Plain Player');
  await withTestDb(async (db) => seedMember(db, id, await profileIdForEmail(db, email), 'player'));
  await player.goto(`/campaigns/${id}`);
  await expect(
    player.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Scenes' }),
  ).toHaveCount(0);
  await player.goto(`/campaigns/${id}/scenes`);
  await expect(player.getByTestId('scenes-not-allowed')).toBeVisible();
  await context.close();
});
