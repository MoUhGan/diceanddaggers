import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { profileIdForEmail, seedMember, withTestDb } from './fixtures/db';
import { readPng, solidPng } from './fixtures/png';

/**
 * T2.30 — the PixiJS map board in a real browser: it draws the private map with its grid,
 * and the pointer → cell chain stays right through zoom, wheel, drag, fit, keys, resize
 * and full screen. Scene: 500×300 px, 50 px cells (10 × 6), solid red image.
 */
const RED: [number, number, number] = [200, 30, 30];

async function register(page: Page, name: string) {
  const email = `mv-${randomUUID()}@example.test`;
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

async function dmWithRedScene(page: Page): Promise<{ campaignId: string; mapUrl: string }> {
  await register(page, 'Map Viewer');
  await page.goto('/campaigns/new');
  await page.getByLabel('Campaign name').fill(`View ${randomUUID().slice(0, 6)}`);
  await page.getByRole('button', { name: 'Create Campaign' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const campaignId = page.url().split('/').pop() ?? '';
  await page.goto(`/campaigns/${campaignId}/scenes`);
  if (!(await page.getByLabel('Scene name').isVisible())) {
    await page.getByRole('button', { name: '✚ New scene' }).first().click();
  }
  await page.getByLabel('Scene name').fill('Red Room');
  await page
    .getByLabel(/Map image/)
    .setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: solidPng(500, 300, RED) });
  await page.getByRole('button', { name: 'Create scene' }).click();
  await page.getByRole('link', { name: 'Open map view of Red Room' }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}/scenes/[0-9a-f-]{36}$`));
  return { campaignId, mapUrl: page.url() };
}

type Cam = { zoom: number; cx: number; cy: number };
async function camera(page: Page): Promise<Cam> {
  const board = page.getByTestId('map-board');
  const n = async (attr: string) => Number(await board.getAttribute(attr));
  return { zoom: await n('data-zoom'), cx: await n('data-center-x'), cy: await n('data-center-y') };
}
/** Page coordinates of a map pixel, from the camera the board reports. */
async function pagePoint(page: Page, mx: number, my: number) {
  const box = await page.locator('.map-canvas-host').boundingBox();
  if (!box) throw new Error('no canvas');
  const c = await camera(page);
  return {
    x: box.x + box.width / 2 + (mx - c.cx) * c.zoom,
    y: box.y + box.height / 2 + (my - c.cy) * c.zoom,
  };
}
async function hoverMap(page: Page, mx: number, my: number) {
  const p = await pagePoint(page, mx, my);
  await page.mouse.move(p.x, p.y);
}
const readout = (page: Page) => page.getByTestId('map-readout');
const near = (a: number[], b: number[], tol = 24) =>
  a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= tol);

test('DM map view: draws the private map and grid; pointer→cell holds through zoom, pan, fit, keys, resize', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await dmWithRedScene(page);

  const board = page.getByTestId('map-board');
  await expect(board).toHaveAttribute('data-status', 'ready');
  await expect(readout(page)).toContainText('Zoom');
  await expect(page.locator('.map-canvas-host canvas')).toHaveCount(1);
  const fitted = await camera(page);
  expect(fitted.cx).toBe(250);
  expect(fitted.cy).toBe(150);

  // The image really is on the WebGL canvas: red inside the map, board colour outside it.
  await expect(async () => {
    const host = page.locator('.map-canvas-host');
    const box = await host.boundingBox();
    const shot = readPng(await host.screenshot());
    const scale = shot.width / (box?.width ?? 1);
    const inside = await pagePoint(page, 275, 175); // centre of cell (5,3), away from lines
    const px = (p: { x: number; y: number }) =>
      shot.at(Math.round((p.x - (box?.x ?? 0)) * scale), Math.round((p.y - (box?.y ?? 0)) * scale));
    expect(near(px(inside), RED)).toBe(true);
    const lineX = await pagePoint(page, 250, 175); // vertical grid line at x = 250
    expect(near(px(lineX), RED)).toBe(false); // lighter where the grid is drawn
    expect(near(shot.at(3, 3), [29, 35, 41], 8)).toBe(true); // empty board corner
  }).toPass({ timeout: 10_000 });

  // Hover → cell.
  await hoverMap(page, 275, 175);
  await expect(readout(page)).toContainText('Cell 5, 3');

  // Zoom in twice with the toolbar: the centre stays, the cell chain stays right.
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const zoomed = await camera(page);
  expect(zoomed.zoom).toBeCloseTo(fitted.zoom * 1.5625, 6);
  expect([zoomed.cx, zoomed.cy]).toEqual([250, 150]);
  await hoverMap(page, 375, 75);
  await expect(readout(page)).toContainText('Cell 7, 1');

  // Wheel zoom keeps the map point under the pointer fixed.
  await hoverMap(page, 125, 225);
  const before = await pagePoint(page, 125, 225);
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(zoomed.zoom);
  const after = await pagePoint(page, 125, 225);
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  await expect(readout(page)).toContainText('Cell 2, 4');

  // Drag pans with the pointer.
  const c0 = await camera(page);
  await page.mouse.down();
  await page.mouse.move(before.x + 60, before.y + 40, { steps: 4 });
  await page.mouse.up();
  const c1 = await camera(page);
  expect(c1.cx).toBeCloseTo(c0.cx - 60 / c0.zoom, 3);
  expect(c1.cy).toBeCloseTo(c0.cy - 40 / c0.zoom, 3);

  // Fit restores the whole-map view.
  await page.getByRole('button', { name: 'Fit' }).click();
  expect(await camera(page)).toEqual(fitted);

  // Keyboard on the focused board: + zooms, arrows pan, 0 fits.
  await page.getByRole('application').focus();
  await page.keyboard.press('+');
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(fitted.zoom * 1.25, 6);
  await page.keyboard.press('ArrowRight');
  expect((await camera(page)).cx).toBeGreaterThan(250);
  await page.keyboard.press('0');
  expect(await camera(page)).toEqual(fitted);

  // Resizing keeps the same map point centred and the same cell under it.
  // (The camera itself is kept: same centre and zoom; only the canvas size changes.)
  const widthBefore = (await page.locator('.map-canvas-host canvas').boundingBox())?.width;
  await page.setViewportSize({ width: 900, height: 640 });
  await expect
    .poll(async () => (await page.locator('.map-canvas-host canvas').boundingBox())?.width)
    .not.toBe(widthBefore);
  expect(await camera(page)).toEqual(fitted);
  await hoverMap(page, 275, 175);
  await expect(readout(page)).toContainText('Cell 5, 3');

  // Full screen and back.
  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid'))).toBe(
    'map-board',
  );
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();

  // Leaving the page tears the canvas down cleanly.
  await page.getByRole('link', { name: 'Back to scenes' }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a player opening the map view URL gets no board and no map image', async ({
  page,
  browser,
}) => {
  const { campaignId, mapUrl } = await dmWithRedScene(page);
  const context = await browser.newContext();
  const player = await context.newPage();
  const email = await register(player, 'Curious Player');
  await withTestDb(async (db) =>
    seedMember(db, campaignId, await profileIdForEmail(db, email), 'player'),
  );
  const assetRequests: string[] = [];
  player.on('request', (r) => {
    if (/\/assets\/[0-9a-f-]{36}\/access|X-Amz-/.test(r.url())) assetRequests.push(r.url());
  });
  await player.goto(mapUrl);
  await expect(player.getByText('Only the DM (or a co-DM allowed to manage scenes)')).toBeVisible();
  await expect(player.getByTestId('map-board')).toHaveCount(0);
  expect(assetRequests).toEqual([]);
  await context.close();
});
