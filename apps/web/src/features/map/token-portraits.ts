'use client';

import { CharacterListResponse } from '@vtt/shared';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { portraitUrl } from '../characters/character-portrait';

/**
 * Character portraits for map tokens (actorId → image URL). Each picture is fetched once;
 * the renderer keeps the loaded texture, so the short-lived link expiring later is fine.
 */
export function useTokenPortraits(campaignId: string, refreshKey: unknown): Map<string, string> {
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { json } = await callGameApi(
          `/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`,
        );
        const sheets = CharacterListResponse.parse(json).data.flatMap((e) =>
          'sheet' in e && e.sheet.portraitAssetId ? [e.sheet] : [],
        );
        const found = await Promise.all(
          sheets.map(async (s) => {
            try {
              return [s.id, await portraitUrl(campaignId, s.portraitAssetId ?? '')] as const;
            } catch {
              return null;
            }
          }),
        );
        if (!live) return;
        setUrls((prev) => {
          const next = new Map(prev);
          for (const f of found) if (f && !next.has(f[0])) next.set(f[0], f[1]);
          return next;
        });
      } catch {
        // no pictures; tokens stay plain
      }
    })();
    return () => {
      live = false;
    };
  }, [campaignId, refreshKey]);
  return urls;
}
