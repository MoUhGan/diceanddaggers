/**
 * How a new campaign's story starts (owner request 2026-11-22): chosen once on New campaign,
 * carried out by the Story page. The AI settings go through this tab's session storage so the
 * DM's ideas never sit in the address bar or the browser history.
 */
export type StoryStartChoice = 'ai' | 'upload' | 'blank';

export type AiSettings = {
  theme: string;
  tone: string;
  chapters: number;
  levelRange: string;
  players: number;
  ideas: string;
};

const key = (campaignId: string) => `dd-story-start:${campaignId}`;

export function saveStoryStart(campaignId: string, s: AiSettings): void {
  try {
    sessionStorage.setItem(key(campaignId), JSON.stringify(s));
  } catch {
    // Private mode etc.: the Story page then shows the AI form instead.
  }
}

/** Read once and forget, so a refresh does not start a second draft. */
export function takeStoryStart(campaignId: string): AiSettings | null {
  try {
    const raw = sessionStorage.getItem(key(campaignId));
    sessionStorage.removeItem(key(campaignId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<AiSettings>;
    if (typeof v.theme !== 'string' || v.theme.trim().length < 2) return null;
    const num = (n: unknown, d: number) =>
      Math.max(1, Math.min(8, typeof n === 'number' && Number.isFinite(n) ? n : d));
    return {
      theme: v.theme.slice(0, 200),
      tone: typeof v.tone === 'string' ? v.tone.slice(0, 400) : '',
      chapters: num(v.chapters, 4),
      levelRange: typeof v.levelRange === 'string' ? v.levelRange.slice(0, 40) : '1-5',
      players: num(v.players, 4),
      ideas: typeof v.ideas === 'string' ? v.ideas.slice(0, 2000) : '',
    };
  } catch {
    return null;
  }
}
