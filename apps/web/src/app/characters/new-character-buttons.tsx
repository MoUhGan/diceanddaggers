'use client';

import { CampaignListResponse, type CampaignSummary } from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';

type Kind = 'new' | 'bring';

/**
 * "✚ New character" and "⇪ Bring a character" from Your characters (owner request
 * 2026-11-23). A character belongs to a campaign, so this asks which one (or goes straight
 * there when there is only one) and opens that campaign's builder / import pop-up.
 */
export function NewCharacterButtons() {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);
  const [asking, setAsking] = useState<Kind | null>(null);
  useEffect(() => {
    let live = true;
    callGameApi('/api/campaigns')
      .then(({ json }) => {
        if (live) {
          setCampaigns(
            CampaignListResponse.parse(json).data.filter((c) => c.status !== 'archived'),
          );
        }
      })
      .catch(() => live && setCampaigns([]));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!asking) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAsking(null);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [asking]);

  const go = (id: string, kind: Kind) =>
    router.push(`/campaigns/${encodeURIComponent(id)}/characters?start=${kind}`);
  const pick = (kind: Kind) => {
    if (!campaigns) return;
    const only = campaigns.length === 1 ? campaigns[0] : undefined;
    if (only) go(only.id, kind);
    else setAsking(kind);
  };

  return (
    <>
      <div className="row new-character-buttons">
        <button type="button" disabled={!campaigns} onClick={() => pick('bring')}>
          ⇪ Bring a character
        </button>
        <button type="button" className="primary" disabled={!campaigns} onClick={() => pick('new')}>
          ✚ New character
        </button>
      </div>
      {asking && (
        <div className="notice-backdrop fate-light" onClick={() => setAsking(null)}>
          <div
            className="dash-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Which campaign?"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="notice-x"
              aria-label="Close"
              onClick={() => setAsking(null)}
            >
              ✕
            </button>
            <h2>{asking === 'new' ? '✚ New character' : '⇪ Bring a character'}</h2>
            {campaigns && campaigns.length > 0 ? (
              <>
                <p className="muted small">
                  Characters belong to a campaign. Which one is this character for?
                </p>
                <ul className="plain stack pick-campaign">
                  {campaigns.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => go(c.id, asking)}>
                        <strong>{c.name}</strong>
                        <span className="muted small">
                          {c.myRole === 'dm' || c.myRole === 'co_dm' ? ' · you are the DM' : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">
                Join a campaign first (with the invite link from your DM), or create your own.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
