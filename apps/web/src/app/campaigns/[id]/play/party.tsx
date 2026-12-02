'use client';

import {
  CharacterListResponse,
  MemberListResponse,
  type CampaignRole,
  type MemberSummary,
} from '@vtt/shared';
import { useEffect, useState } from 'react';
import type { Presence } from '../../../../features/live/use-campaign-live';
import { CharacterPortrait } from '../../../../features/characters/character-portrait';
import { CharacterHover, type CardCharacter } from '../../../../features/characters/character-card';
import { callGameApi } from '../../../../lib/game-api';
import { PartyRowActions } from './party-actions';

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

export function Party({
  campaignId,
  presence,
  dmSide = false,
}: {
  campaignId: string;
  presence: Presence;
  /** DM or co-DM: may send a player's character away or remove the player. */
  dmSide?: boolean;
}) {
  const [members, setMembers] = useState<MemberSummary[] | null>(null);
  // Someone present who is not on our roster yet (just joined): reload the roster.
  const unknown = [...presence.keys()].some(
    (id) => members !== null && !members.some((m) => m.profileId === id),
  );
  const [loads, setLoads] = useState(0);
  // Each player's class (owner decision 2026-11-18: class is shared with the table), from the
  // character they chose to play, else their first one.
  const [classes, setClasses] = useState<Map<string, Omit<CardCharacter, 'playedBy'>>>(new Map());
  /** The character each player has chosen for the table (owner → name). */
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/members`)
      .then(({ json }) => {
        if (!cancelled) setMembers(MemberListResponse.parse(json).data);
      })
      .catch(() => undefined); // the list simply stays as it was
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`)
      .then(({ json }) => {
        if (cancelled) return;
        const byOwner = new Map<string, Omit<CardCharacter, 'playedBy'> & { picked: boolean }>();
        for (const e of CharacterListResponse.parse(json).data) {
          const c =
            e.view === 'full'
              ? {
                  owner: e.sheet.ownerProfileId,
                  name: e.sheet.name,
                  classLabel: e.sheet.classLabel,
                  portraitAssetId: e.sheet.portraitAssetId,
                  picked: e.sheet.isSelected,
                  healthBand: (e.sheet.hpCurrent <= 0
                    ? 'down'
                    : e.sheet.hpCurrent < e.sheet.hpMax / 2
                      ? 'wounded'
                      : 'healthy') as CardCharacter['healthBand'],
                  stats: {
                    level: e.sheet.level,
                    speciesLabel: e.sheet.speciesLabel,
                    armorClass: e.sheet.armorClass,
                    speed: e.sheet.speed,
                    abilityScores: e.sheet.abilityScores,
                    build: e.sheet.build,
                    levels: e.sheet.levels,
                  },
                }
              : {
                  owner: e.summary.ownerProfileId,
                  name: e.summary.name,
                  classLabel: e.summary.classLabel,
                  portraitAssetId: e.summary.portraitAssetId,
                  picked: e.summary.isSelected,
                  healthBand: e.summary.healthBand,
                  stats: e.summary.stats,
                };
          const had = byOwner.get(c.owner);
          if (!had || (c.picked && !had.picked)) byOwner.set(c.owner, c);
        }
        setClasses(byOwner);
        setChosen(
          new Map(
            [...byOwner].flatMap(([owner, x]) => (x.picked ? [[owner, x.name] as const] : [])),
          ),
        );
      })
      .catch(() => undefined); // no icons, the roster still shows
    return () => {
      cancelled = true;
    };
  }, [campaignId, loads]);

  useEffect(() => {
    if (unknown && loads < 5) setLoads((n) => n + 1);
  }, [unknown, loads]);

  if (!members) return null;
  const online = members.filter((m) => (presence.get(m.profileId) ?? 'offline') !== 'offline');
  // DM side first, then players, then spectators; online people first within each group.
  const GROUPS: { label: string; roles: CampaignRole[] }[] = [
    { label: 'DM', roles: ['dm', 'co_dm'] },
    { label: 'Players', roles: ['player'] },
    { label: 'Spectators', roles: ['spectator'] },
  ];
  const rank = { online: 0, away: 1, offline: 2 } as const;
  return (
    <section aria-labelledby="party-heading" className="party">
      <h2 id="party-heading" className="small">
        At the table <span className="muted">({online.length} online)</span>
      </h2>
      {notice && (
        <p
          role={notice.ok ? 'status' : 'alert'}
          className={`small ${notice.ok ? 'notice' : 'alert'}`}
        >
          {notice.text}
        </p>
      )}
      <ul className="plain party-list" data-testid="party">
        {GROUPS.flatMap((g) => {
          const people = members
            .filter((m) => g.roles.includes(m.role))
            .sort(
              (a, b) =>
                rank[presence.get(a.profileId) ?? 'offline'] -
                  rank[presence.get(b.profileId) ?? 'offline'] ||
                a.displayName.localeCompare(b.displayName),
            );
          if (people.length === 0) return [];
          return [
            <li key={`group-${g.label}`} className="party-group" aria-hidden="true">
              {g.label}
            </li>,
            ...people.map((m) => {
              const status = presence.get(m.profileId) ?? 'offline';
              return (
                <li
                  key={m.profileId}
                  data-profile-id={m.profileId}
                  data-presence={status}
                  className={m.isSelf ? "party-row is-self" : "party-row"}
                  title={`${ROLE_TEXT[m.role]} · ${STATUS_TEXT[status]}`}
                >
                  <span className={`presence-dot presence-${status}`} aria-hidden="true" />
                  {m.role === 'player' && (
                    <CharacterPortrait
                      campaignId={campaignId}
                      portraitAssetId={classes.get(m.profileId)?.portraitAssetId}
                      classLabel={classes.get(m.profileId)?.classLabel}
                      size={32}
                      name={classes.get(m.profileId)?.name ?? m.displayName}
                    />
                  )}
                  <span className="party-name">
                    {(() => {
                      // Players show the character they play; hovering shows the account.
                      const pc = m.role === 'player' ? classes.get(m.profileId) : undefined;
                      if (!pc) return m.displayName;
                      return (
                        <CharacterHover
                          campaignId={campaignId}
                          c={{ ...pc, playedBy: m.displayName }}
                        >
                          <strong>{pc.name}</strong>
                        </CharacterHover>
                      );
                    })()}
                    {m.isSelf && <span className="visually-hidden"> (you)</span>}
                    {m.role === 'co_dm' && <span className="chip chip-muted">co-DM</span>}
                  </span>
                  <span className="muted small">{STATUS_TEXT[status]}</span>
                  <PartyRowActions
                    campaignId={campaignId}
                    member={m}
                    characterName={chosen.get(m.profileId) ?? null}
                    dmSide={dmSide}
                    onChanged={(text) => {
                      setNotice({ ok: true, text });
                      setLoads((n) => n + 1);
                    }}
                    onError={(text) => setNotice({ ok: false, text })}
                  />
                </li>
              );
            }),
          ];
        })}
      </ul>
    </section>
  );
}
