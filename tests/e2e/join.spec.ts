import { createCampaign } from './fixtures/campaign';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { latestLinkFor } from './mailpit';

/** T1.15 — joining a campaign from an invitation link, in real browsers. */
async function register(page: Page, name: string, path = '/register') {
  const email = `jn-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  if (page.url() !== `http://localhost:3000${path}`) await page.goto(path);
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  return { email, password };
}

async function ownerWithInvite(page: Page, role = 'player') {
  const tag = randomUUID().slice(0, 6);
  await register(page, `Owner ${tag}`);
  await expect(page).toHaveURL(/:\d+\/$/);
  await createCampaign(page, `Quest ${tag}`);
  await page.getByRole('button', { name: 'Invite players' }).click();
  const invites = page.getByRole('region', { name: 'Invitations' });
  await invites.getByLabel('Join as').selectOption(role);
  await invites.getByRole('button', { name: 'Create invitation link' }).click();
  const url = await invites.getByLabel('Invitation link', { exact: true }).inputValue();
  return { url, code: url.split('#')[1] ?? '', name: `Quest ${tag}`, campaignUrl: page.url() };
}

test('signed-out guest: link → create account → confirm email → join; code never sent to a server', async ({
  page,
  browser,
}) => {
  const invite = await ownerWithInvite(page);
  const context = await browser.newContext();
  const guest = await context.newPage();
  const seen: string[] = [];
  guest.on('request', (r) => seen.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`));

  await guest.goto(invite.url);
  await expect(guest.getByTestId('join-signed-out')).toBeVisible();
  expect(guest.url()).toBe('http://localhost:3000/join'); // code removed from the address bar
  // Nothing about the campaign is shown before joining.
  await expect(guest.getByText(invite.name)).toHaveCount(0);

  await guest.getByRole('link', { name: 'Create an account' }).click();
  await expect(guest).toHaveURL(/\/register\?next=%2Fjoin$|\/register\?next=\/join$/);
  const { email } = await register(
    guest,
    'Guest Player',
    new URL(guest.url()).pathname + new URL(guest.url()).search,
  );
  await expect(guest).toHaveURL(/\/join$/);
  await expect(guest.getByTestId('join-unverified')).toBeVisible();

  await guest.goto(await latestLinkFor(email, 'Confirm your Dice & Daggers email'));
  // The verified page points back; this browser is signed in, so carry on to the join page.
  await expect(guest.getByTestId('email-verified')).toBeVisible();
  await guest.getByRole('link', { name: 'carry on' }).click();
  await expect(guest).toHaveURL(/\/join$/);
  await guest.getByRole('button', { name: 'Join campaign' }).click();
  await expect(guest.getByTestId('join-done')).toContainText(`You joined ${invite.name} as Player`);
  await guest.getByRole('link', { name: 'Open campaign' }).click();
  await expect(guest.getByTestId('campaign-title')).toHaveText(invite.name);

  // The code only ever travelled in the body of the redeem call to game-api.
  const carrying = seen.filter((s) => s.includes(invite.code));
  expect(carrying).toHaveLength(1);
  expect(carrying[0]).toMatch(/^POST http:\/\/localhost:4000\/api\/invites\/redeem /);
  // Used and forgotten on this device.
  expect(await guest.evaluate(() => localStorage.getItem('vtt.pendingInvite'))).toBeNull();

  await page.goto(invite.campaignUrl);
  await expect(page.getByRole('region', { name: 'Members', exact: true }).first()).toContainText(
    'Guest Player',
  );
  await context.close();
});

test('opening the link again as a member says "already a member"; a revoked link is generic', async ({
  page,
  browser,
}) => {
  const invite = await ownerWithInvite(page, 'spectator');
  const context = await browser.newContext();
  const guest = await context.newPage();
  const { email } = await register(guest, 'Second Guest');
  await guest.goto(await latestLinkFor(email, 'Confirm your Dice & Daggers email'));

  await guest.goto(invite.url);
  await guest.getByRole('button', { name: 'Join campaign' }).click();
  await expect(guest.getByTestId('join-done')).toContainText('as Spectator');

  await guest.goto(invite.url); // the single-use link is now used up
  await guest.getByRole('button', { name: 'Join campaign' }).click();
  await expect(guest.getByTestId('join-done')).toContainText(
    `You are already a member of ${invite.name}`,
  );

  // A revoked link: nothing specific is revealed.
  await page.goto(invite.campaignUrl);
  await page.getByRole('button', { name: 'Invite players' }).click();
  const invites = page.getByRole('region', { name: 'Invitations' });
  await invites.getByRole('button', { name: 'Create invitation link' }).click();
  const second = await invites.getByLabel('Invitation link', { exact: true }).inputValue();
  await page.reload();
  await page.getByRole('button', { name: 'Invite players' }).click();
  await page
    .getByRole('region', { name: 'Invitations' })
    .getByTestId('invite-row')
    .filter({ hasText: 'Open' })
    .getByRole('button', { name: 'Revoke' })
    .click();
  await expect(page.getByRole('region', { name: 'Invitations' }).getByRole('status')).toContainText(
    'revoked',
  );

  const other = await context.browser()?.newContext();
  if (!other) throw new Error('no browser');
  const stranger = await other.newPage();
  const s = await register(stranger, 'Stranger');
  await stranger.goto(await latestLinkFor(s.email, 'Confirm your Dice & Daggers email'));
  await stranger.goto(second);
  await stranger.getByRole('button', { name: 'Join campaign' }).click();
  await expect(stranger.getByTestId('join-invalid')).toContainText(
    'This invitation link is not valid any more',
  );
  await expect(stranger.getByText(invite.name)).toHaveCount(0);
  await other.close();
  await context.close();
});

test('/join without a link explains what to do', async ({ page }) => {
  await page.goto('/join');
  await expect(page.getByTestId('join-no-invite')).toBeVisible();
});
