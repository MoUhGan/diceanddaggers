'use client';

import { PartyHealthResponse, type PartyHealthEntry } from '@vtt/shared';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { CharacterPortrait } from '../characters/character-portrait';

const REFRESH_MS = 10_000;

/**
 * Every hero's health in one strip above the map, for the whole table (playtest 2026-12-20).
 * Read again at once when the fight changes, and every ten seconds for healing from a sheet.
 */
export function PartyHealth({
  campaignId,
  refreshKey,
}: {
  campaignId: string;
  /** Changes whenever the fight does. */
  refreshKey: unknown;
}) {
  const [party, setParty] = useState<PartyHealthEntry[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => {
      if (document.hidden) return;
      callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/party-health`)
        .then(({ json }) => live && setParty(PartyHealthResponse.parse(json).data))
        .catch(() => undefined); // the last known health stays
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [campaignId, refreshKey]);

  if (!party.length) return null;
  return (
    <ul className="party-health" aria-label="The party's health" data-testid="party-health">
      {party.map((p) => {
        const pct = p.hp.max > 0 ? Math.max(0, Math.min(100, (p.hp.current / p.hp.max) * 100)) : 0;
        const level = p.hp.current <= 0 ? 'down' : pct <= 25 ? 'low' : pct <= 50 ? 'mid' : 'ok';
        return (
          <li key={p.actorId} className={`ph-${level}${p.isMine ? ' is-mine' : ''}`}>
            <CharacterPortrait
              campaignId={campaignId}
              portraitAssetId={p.portraitAssetId}
              classLabel={p.classLabel}
              size={32}
              name={p.name}
            />
            <span className="ph-text">
              <span className="ph-name">{p.name}</span>
              <span className="ph-bar" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </span>
            </span>
            <span className="ph-hp">
              {level === 'down' ? 'Down' : `${p.hp.current}/${p.hp.max}`}
              {p.hp.temp > 0 && <small title="Temporary HP"> +{p.hp.temp}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
