'use client';

import { MemberListResponse, type CampaignRole, type MemberSummary } from '@vtt/shared';
import { useEffect, useState } from 'react';
import type { Presence } from '../../../../features/live/use-campaign-live';
import { callGameApi } from '../../../../lib/game-api';

/**
 * Who is at the table (T2.37). Names and roles come from the roster every member may read;
 * presence comes live from the game server. Status is written out, not shown by colour only.
 */

const ROLE_TEXT: Record<CampaignRole, string> = {
  dm: 'DM',
  co_dm: 'Co-DM',
  player: 'Player',
  spectator: 'Spectator',
};
const STATUS_TEXT = { online: 'Online', away: 'Away', offline: 'Offline' } as const;

export function Party({ campaignId, presence }: { campaignId: string; presence: Presence }) {
  const [members, setMembers] = useState<MemberSummary[] | null>(null);
  // Someone present who is not on our roster yet (just joined): reload the roster.
  const unknown = [...presence.keys()].some(
    (id) => members !== null && !members.some((m) => m.profileId === id),
  );
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/members`)
      .then(({ json }) => {
        if (!cancelled) setMembers(MemberListResponse.parse(json).data);
      })
      .catch(() => undefined); // the list simply stays as it was
    return () => {
      cancelled = true;
    };
  }, [campaignId, loads]);

  useEffect(() => {
    if (unknown && loads < 5) setLoads((n) => n + 1);
  }, [unknown, loads]);

  if (!members) return null;
  return (
    <section aria-labelledby="party-heading" className="party">
      <h2 id="party-heading" className="small">
        At the table
      </h2>
      <ul className="plain party-list" data-testid="party">
        {members.map((m) => {
          const status = presence.get(m.profileId) ?? 'offline';
          return (
            <li key={m.profileId} data-profile-id={m.profileId} data-presence={status}>
              <span className={`presence-dot presence-${status}`} aria-hidden="true" />
              {m.displayName}
              {m.isSelf && ' (you)'}{' '}
              <span className="muted small">
                {ROLE_TEXT[m.role]} · {STATUS_TEXT[status]}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
