'use client';

import { Icon } from '../../../../features/ui/icon';
import { CampaignDetail } from '@vtt/shared';
import { useEffect, useState } from 'react';
import { ObituaryCard, useMemorial } from '../../../../features/combat/fate';
import { callGameApi } from '../../../../lib/game-api';

/**
 * The Memorial (owner request 2026-11-20): every character who fell in this campaign, with
 * their obituary. Any member reads it; the DM side can write last words.
 */
export function MemorialList({ campaignId }: { campaignId: string }) {
  const { deaths, setDeaths } = useMemorial(campaignId);
  const [dm, setDm] = useState(false);
  useEffect(() => {
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`)
      .then(({ json }) => {
        const c = CampaignDetail.parse((json as { data: unknown }).data);
        setDm(c.myRole === 'dm' || c.myRole === 'co_dm');
      })
      .catch(() => undefined);
  }, [campaignId]);
  return (
    <section aria-labelledby="memorial-title" className="memorial">
      <h1 id="memorial-title">
        <Icon name="flame" /> Memorial
      </h1>
      <p className="muted">
        The heroes who fell in this campaign. May their dice roll higher elsewhere.
      </p>
      {deaths === null ? (
        <p className="muted">Loading…</p>
      ) : deaths.length === 0 ? (
        <p className="muted">Nobody has fallen yet. Long may it last.</p>
      ) : (
        <div className="memorial-grid">
          {deaths.map((d) => (
            <ObituaryCard
              key={d.id}
              d={d}
              canEdit={dm ? { campaignId } : undefined}
              onSaved={(n) => setDeaths((list) => (list ?? []).map((x) => (x.id === n.id ? n : x)))}
            />
          ))}
        </div>
      )}
    </section>
  );
}
