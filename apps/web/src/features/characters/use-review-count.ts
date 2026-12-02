'use client';

import { CharacterListResponse, Me, type CampaignDetail } from '@vtt/shared';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';

/** How often the header checks for newly submitted characters. */
const POLL_MS = 60_000;

/**
 * How many characters wait for this person's review (owner request 2026-12-02: the DM should
 * see at a glance that a sheet is waiting). Same rule as the Characters page's queue: the owner
 * DM reviews every submitted sheet, a co-DM with the review grant all but their own.
 * Rechecked on every page change, when the window regains focus and once a minute.
 */
export function useReviewCount(campaign: CampaignDetail | null, path: string): number {
  const [count, setCount] = useState(0);
  const id = campaign?.canReviewCharacters ? campaign.id : null;
  const isOwner = campaign?.isOwner ?? false;

  useEffect(() => {
    if (!id) {
      setCount(0);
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
        const n = CharacterListResponse.parse(list.json).data.filter(
          (e) =>
            e.view === 'full' &&
            e.sheet.status === 'pending_review' &&
            (isOwner || e.sheet.ownerProfileId !== myId),
        ).length;
        if (live) setCount(n);
      } catch {
        // A failed check keeps the last count; the Characters page shows the real queue.
      }
    };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [id, isOwner, path]);

  return count;
}
