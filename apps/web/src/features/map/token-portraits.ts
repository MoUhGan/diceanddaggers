'use client';

import {
  CharacterListResponse,
  TOKEN_COLORS,
  type CharacterSheet,
  type TokenColor,
} from '@vtt/shared';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { portraitUrl } from '../characters/character-portrait';

/**
 * What map tokens need from the characters (owner request 2026-11-18): each player
 * character's portrait (actorId → image URL) and token colour (actorId → hex), and which
 * actors are player characters at all (everything else is the DM's: red). Portraits load
 * once; the renderer keeps the texture, so the short-lived link expiring later is fine.
 * Fires again on the window event \`vtt:characters-changed\` (e.g. a new colour).
 */
export const CHARACTERS_CHANGED = 'vtt:characters-changed';
export const DM_TOKEN_COLOR = 0xdc2626;

export type TokenLooks = {
  urls: ReadonlyMap<string, string>;
  colors: ReadonlyMap<string, number>;
  pcs: ReadonlySet<string>;
  /** Full sheets this viewer may see (the DM: all of them), for the map hover card. */
  sheets: ReadonlyMap<string, CharacterSheet>;
};

export function useTokenPortraits(campaignId: string, refreshKey: unknown): TokenLooks {
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const [colors, setColors] = useState<Map<string, number>>(new Map());
  const [pcs, setPcs] = useState<Set<string>>(new Set());
  const [sheets, setSheets] = useState<Map<string, CharacterSheet>>(new Map());
  const [bump, setBump] = useState(0);
  useEffect(() => {
    const again = () => setBump((n) => n + 1);
    window.addEventListener(CHARACTERS_CHANGED, again);
    return () => window.removeEventListener(CHARACTERS_CHANGED, again);
  }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { json } = await callGameApi(
          `/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`,
        );
        const list = CharacterListResponse.parse(json).data;
        const full = new Map(
          list.flatMap((e) => (e.view === 'full' ? [[e.sheet.id, e.sheet] as const] : [])),
        );
        const all = list.map((e) =>
          e.view === 'full'
            ? { id: e.sheet.id, portrait: e.sheet.portraitAssetId, color: e.sheet.tokenColor }
            : {
                id: e.summary.id,
                portrait: e.summary.portraitAssetId,
                color: e.summary.tokenColor,
              },
        );
        if (!live) return;
        setPcs(new Set(all.map((c) => c.id)));
        setSheets(full);
        setColors(
          new Map(
            all.flatMap((c) =>
              c.color && c.color in TOKEN_COLORS
                ? [[c.id, TOKEN_COLORS[c.color as TokenColor]] as const]
                : [],
            ),
          ),
        );
        const found = await Promise.all(
          all
            .filter((c) => c.portrait)
            .map(async (c) => {
              try {
                return [c.id, await portraitUrl(campaignId, c.portrait ?? '')] as const;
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
        // no pictures or colours; tokens stay plain
      }
    })();
    return () => {
      live = false;
    };
  }, [campaignId, refreshKey, bump]);
  return { urls, colors, pcs, sheets };
}
