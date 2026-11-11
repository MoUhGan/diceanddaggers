'use client';

import {
  CampaignDetail,
  CharacterListResponse,
  Me,
  type CharacterSheet,
  type CharacterSummary,
} from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, GameApiError } from '../../lib/game-api';

/**
 * The campaign, who I am, and the player characters I may see (T2.03). The server decides
 * full sheet vs summary; this only sorts the answer into "mine" and "everyone else".
 */
export type CampaignCharacters = {
  campaign: CampaignDetail;
  me: string;
  /** My own characters (full sheets). */
  mine: CharacterSheet[];
  /** Other people's characters: full sheets for the DM, otherwise summaries. */
  others: (
    { view: 'full'; sheet: CharacterSheet } | { view: 'summary'; summary: CharacterSummary }
  )[];
};

export type CharactersState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; data: CampaignCharacters };

export function useCampaignCharacters(campaignId: string) {
  const [state, setState] = useState<CharactersState>({ kind: 'loading' });
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;

  const load = useCallback(async () => {
    try {
      const [c, me, list] = await Promise.all([
        callGameApi(base),
        callGameApi('/api/me'),
        callGameApi(`${base}/actors?kind=pc`),
      ]);
      const campaign = CampaignDetail.parse((c.json as { data: unknown }).data);
      const myId = Me.parse((me.json as { data: unknown }).data).profileId;
      const entries = CharacterListResponse.parse(list.json).data;
      const mine: CharacterSheet[] = [];
      const others: CampaignCharacters['others'] = [];
      for (const e of entries) {
        if (e.view === 'full' && e.sheet.ownerProfileId === myId) mine.push(e.sheet);
        else others.push(e);
      }
      setState({ kind: 'ready', data: { campaign, me: myId, mine, others } });
    } catch (err) {
      setState(
        err instanceof GameApiError && err.failure.status === 404
          ? { kind: 'missing' }
          : { kind: 'error' },
      );
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  return { state, reload: load };
}
