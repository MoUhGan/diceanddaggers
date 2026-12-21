import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createCampaign } from './fixtures/campaign';
import { confirmEmail } from './fixtures/confirm-email';
import { withTestDb } from './fixtures/db';

/** DM help (owner request 2026-12-20): the builder asks the DM; help shows folded at the table. */
const STORY = {
  title: 'The Drowned Lamp',
  premise: 'A cursed lamp wrecks ships.',
  currentChapterId: 'c1',
  dmExperience: 'first',
  chapters: [
    {
      id: 'c1',
      title: 'Lights Out',
      summary: 'Put out the lamp.',
      scenes: [
        {
          id: 's1',
          title: 'Broken Steps',
          place: 'Cliff path',
          description: 'The heroes land below the tower.',
          help: {
            now: 'Read the intro aloud, then ask who climbs first.',
            stuck: 'Old Jorren points at the key on Mara’s belt.',
            offTrack: 'A ship’s lantern swings toward the rocks.',
            rolls: 'DC 10 Wisdom (Insight) to see that Mara is hiding something.',
          },
        },
      ],
      locations: [
        { id: 'l0', name: 'Cliff path', readAloud: 'Rain lashes the steps.' },
        {
          id: 'l1',
          name: 'Lamp room',
          encounters: [
            {
              id: 'e1',
              name: 'The dead glow',
              monsters: '2 Skeleton',
              help: { run: 'They walk at the nearest hero.', adjust: '' },
            },
          ],
        },
      ],
    },
  ],
};

test('the builder asks the DM’s experience, and help is folded beside scenes and battles', async ({
  page,
}) => {
  page.setDefaultTimeout(8_000);
  const email = `help-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Display name').fill('New DM');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1$/);
  await confirmEmail(page);
  const id = await createCampaign(page, `Help ${randomUUID().slice(0, 6)}`);

  await page.goto(`/campaigns/${id}/story?start=ai`);
  const forge = page.getByRole('dialog', { name: 'The Story Forge' });
  await expect(forge).toBeVisible();
  const ask = forge.getByRole('group', { name: 'HAVE YOU RUN A GAME BEFORE?' });
  await expect(ask.getByRole('button', { name: 'First time' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await ask.getByRole('button', { name: 'Many times' }).click();
  await expect(ask.getByRole('button', { name: 'Many times' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // The finished story reads top to bottom: the story, then each scene with all it needs.
  await page.goto(`/campaigns/${id}/story`);
  await page.getByRole('button', { name: /^(Upload a story file|Story files)/ }).click();
  await page.getByTestId('story-upload').setInputFiles({
    name: 'story.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(STORY)),
  });
  const preview = page.getByTestId('story-preview');
  await expect(preview.getByText('A cursed lamp wrecks ships.')).toBeVisible();
  const steps = preview.locator('.story-step');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toContainText('Broken Steps');
  await expect(steps.nth(0)).toContainText('Cliff path');
  await expect(steps.nth(0).getByText('Rain lashes the steps.')).toBeVisible();
  await expect(steps.nth(1).locator('.story-battle')).toContainText('The dead glow');

  await withTestDb((c) =>
    c.query(
      `INSERT INTO campaign_stories (campaign_id, story, version) VALUES ($1, $2, 1)
       ON CONFLICT (campaign_id) DO UPDATE SET story = $2`,
      [id, JSON.stringify(STORY)],
    ),
  );
  await page.goto(`/campaigns/${id}/play`);
  await page.getByRole('tab', { name: /Story/ }).click();
  const battle = page.locator('.story-battle .dm-help').first();
  await expect(battle.getByText('They walk at the nearest hero.')).toBeHidden();
  await battle.locator('summary').click();
  await expect(battle.getByText('They walk at the nearest hero.')).toBeVisible();
  // An empty part is not shown at all.
  await expect(battle.getByText('Too hard or too easy?')).toHaveCount(0);

  await page
    .getByRole('button', { name: /next\?/ })
    .first()
    .click();
  const next = page.getByRole('dialog', { name: /next\?/ });
  await next.locator('.dm-help summary').click();
  await expect(next.getByText('Old Jorren points at the key')).toBeVisible();
});
