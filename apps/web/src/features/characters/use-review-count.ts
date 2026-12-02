'use client';

import { CampaignDetail, CharacterListResponse, Me, type CharacterSheet } from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';

/** Sent after a review decision, so every count on the page updates at once. */
export const REVIEWS_CHANGED = 'vtt:reviews-changed';

/** How often the header checks for newly submitted characters. */
const POLL_MS = 60_000;

/**
 * Characters waiting for this person's review (owner request 2026-12-02: the DM should see at a
 * glance that a sheet is waiting, and review it from the table). Same rule as the Characters
 * page's queue: the owner DM reviews every submitted sheet, a co-DM with the review grant all
 * but their own. Rechecked when `refreshKey` changes, when the window regains focus and on a
 * timer. Presentation only: the server checks the reviewer again on every decision.
 */
export function useReviewQueue(
  campaign: Pick<CampaignDetail, 'id' | 'canReviewCharacters' | 'isOwner'> | null,
  refreshKey: unknown = null,
  pollMs = POLL_MS,
): { waiting: CharacterSheet[]; reload: () => void } {
  const [waiting, setWaiting] = useState<CharacterSheet[]>([]);
  const [tick, setTick] = useState(0);
  const id = campaign?.canReviewCharacters ? campaign.id : null;
  const isOwner = campaign?.isOwner ?? false;
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!id) {
      setWaiting([]);
      return;
    }
    let live = true;
    const check = async () => {
      try {
        const base = `/api/campaigns/${encodeURIComponent(id)}`;
        const [list, me] = await Promise.all([
          callGameApi(`${base}/actors?kind=pc`),
          isOwner ? Promise.resolve(null) : callGameApi('/api/me'),
        ]);
        const myId = me ? Me.parse((me.json as { data: unknown }).data).profileId : null;
        const rows = CharacterListResponse.parse(list.json).data.flatMap((e) =>
          e.view === 'full' &&
          e.sheet.status === 'pending_review' &&
          (isOwner || e.sheet.ownerProfileId !== myId)
            ? [e.sheet]
            : [],
        );
        if (live) setWaiting(rows);
      } catch {
        // A failed check keeps the last list; the Characters page shows the real queue.
      }
    };
    void check();
    const timer = setInterval(() => void check(), pollMs);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    window.addEventListener(REVIEWS_CHANGED, onFocus);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(REVIEWS_CHANGED, onFocus);
    };
  }, [id, isOwner, refreshKey, tick, pollMs]);

  return { waiting, reload };
}

/** How many characters wait for this person's review (the header badge). */
export function useReviewCount(campaign: CampaignDetail | null, path: string): number {
  return useReviewQueue(campaign, path).waiting.length;
}

/** The campaign's details, for a component that has only its id (null until loaded). */
export function useCampaignDetail(campaignId: string): CampaignDetail | null {
  const [c, setC] = useState<CampaignDetail | null>(null);
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`)
      .then(({ json }) => {
        if (live) setC(CampaignDetail.parse((json as { data: unknown }).data));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [campaignId]);
  return c;
}
