import {
  CAMPAIGN_DESCRIPTION_MAX,
  CAMPAIGN_NAME_MAX,
  CampaignDetail,
  NEW_CAMPAIGN_NAME,
  type StoryDoc,
} from '@vtt/shared';
import { callGameApi } from '../../lib/game-api';

/** What the story said the last time it was loaded or saved (null = no story yet). */
export type StoryHead = { title: string; playerIntro: string } | null;

export const storyHead = (s: StoryDoc | null): StoryHead =>
  s ? { title: s.title.trim(), playerIntro: s.playerIntro.trim() } : null;

const cut = (s: string, max: number) => Array.from(s.trim()).slice(0, max).join('').trim();

/**
 * One name per campaign (owner request 2026-11-24): the story's title is the campaign's name
 * and its player intro the description. After a story save the owner's campaign follows it —
 * but only while it still has the placeholder name, or when the DM changed the title, so a
 * name set by hand in Settings stays until the story title is edited.
 *
 * Best effort: the story is already saved, so a failure here only leaves the old name.
 */
export async function nameCampaignFromStory(
  campaignId: string,
  doc: StoryDoc,
  before: StoryHead,
): Promise<boolean> {
  try {
    const path = `/api/campaigns/${encodeURIComponent(campaignId)}`;
    const c = CampaignDetail.parse(((await callGameApi(path)).json as { data: unknown }).data);
    if (!c.isOwner || c.isLibrary || c.status === 'archived') return false;
    const title = cut(doc.title, CAMPAIGN_NAME_MAX);
    const intro = cut(doc.playerIntro, CAMPAIGN_DESCRIPTION_MAX);
    const changes: { name?: string; description?: string } = {};
    if (
      title &&
      title !== c.name &&
      (c.name === NEW_CAMPAIGN_NAME || (before !== null && title !== before.title))
    ) {
      changes.name = title;
    }
    if (
      intro &&
      intro !== c.description &&
      (c.description === '' || (before !== null && intro !== before.playerIntro))
    ) {
      changes.description = intro;
    }
    if (!changes.name && !changes.description) return false;
    await callGameApi(path, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'if-match': `"${c.version}"` },
      body: JSON.stringify(changes),
    });
    return true;
  } catch {
    return false;
  }
}
