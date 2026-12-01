'use client';

import { Icon } from '../../../../features/ui/icon';
import { CampaignDetail, CharacterReadinessResponse, type StoryDoc } from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Popup } from '../../../../features/ui/popup';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';
import { InvitePanel } from '../invite-panel';

/**
 * From the story to the table (owner request 2026-12-01): a bar pinned to the bottom of the
 * story page with the three next steps: build the maps, invite players, start the campaign.
 * Start activates a draft campaign and opens the table. The server checks every step.
 */

const parseDetail = (json: unknown) => CampaignDetail.parse((json as { data: unknown }).data);

export function StartBar({
  campaignId,
  story,
  building,
  onBuildMaps,
  beforeStart,
  glow,
}: {
  campaignId: string;
  story: StoryDoc;
  building: boolean;
  onBuildMaps: () => void;
  /** Saves unsaved story edits; false stops the start. */
  beforeStart: () => Promise<boolean>;
  /** Changes when a new story was just written, to light the bar up. */
  glow: number;
}) {
  const router = useRouter();
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [players, setPlayers] = useState<{ joined: number; ready: number } | null>(null);
  const [inviting, setInviting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, r] = await Promise.all([
        callGameApi(base),
        callGameApi(`${base}/character-readiness`).catch(() => null),
      ]);
      setCampaign(parseDetail(c.json));
      if (r) {
        const d = CharacterReadinessResponse.parse(r.json).data;
        if (d.view === 'manager') {
          setPlayers({
            joined: d.players.length,
            ready: d.players.filter((p) => p.eligible).length,
          });
        }
      }
    } catch {
      /* the bar just stays without counts */
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!campaign || campaign.status === 'archived') return null;
  if (!campaign.isOwner && !campaign.canInvite) return null;

  const places = story.chapters.flatMap((ch) => ch.locations);
  const mapsDone = places.length > 0 && places.every((p) => p.sceneId);
  const needsActivating = campaign.status === 'draft';

  const start = async () => {
    if (starting) return;
    if (
      players &&
      players.joined === 0 &&
      !window.confirm('Nobody has joined yet. Start the campaign without players?')
    ) {
      return;
    }
    setStarting(true);
    setError(null);
    try {
      if (!(await beforeStart())) return;
      if (needsActivating) {
        await callGameApi(base, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', 'if-match': `"${campaign.version}"` },
          body: JSON.stringify({ status: 'active' }),
        });
      }
      router.push(`/campaigns/${encodeURIComponent(campaignId)}/play`);
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 412) {
        await load();
        setError('This campaign was changed somewhere else. Try Start again.');
      } else setError(describeFailure(err));
      setStarting(false);
    }
  };

  return (
    <>
      <div className="start-bar" key={glow} data-glow={glow > 0 || undefined}>
        <span className="start-bar-lead">
          {needsActivating ? 'Your story is ready.' : 'Ready for the table.'}
        </span>
        <div className="start-bar-steps">
          {places.length > 0 && (
            <button
              type="button"
              className={mapsDone ? 'start-bar-done' : undefined}
              disabled={building}
              title="A map scene for every place in the story, monsters hidden"
              onClick={onBuildMaps}
            >
              {building ? (
                <>
                  <Icon name="hourglass" /> Building maps…
                </>
              ) : mapsDone ? (
                <>
                  <Icon name="map" /> Maps built <Icon name="check" />
                </>
              ) : (
                <>
                  <Icon name="map" /> Build the maps
                </>
              )}
            </button>
          )}
          {campaign.canInvite && (
            <button type="button" onClick={() => setInviting(true)}>
              <Icon name="mail" /> Invite players
              {players && (
                <span className="start-bar-count">
                  {' '}
                  ({players.joined} joined
                  {players.joined > 0 ? `, ${players.ready} ready` : ''})
                </span>
              )}
            </button>
          )}
        </div>
        {error && (
          <span className="start-bar-error" role="alert">
            {error}
          </span>
        )}
        {(campaign.isOwner || !needsActivating) && (
          <button
            type="button"
            className="primary start-bar-go"
            disabled={starting}
            onClick={() => void start()}
          >
            {starting ? (
              'Opening the table…'
            ) : needsActivating ? (
              <>
                <Icon name="play" /> Start campaign
              </>
            ) : (
              <>
                <Icon name="play" /> Go to the table
              </>
            )}
          </button>
        )}
      </div>
      {inviting && (
        <Popup
          label="Invite players"
          onClose={() => {
            setInviting(false);
            void load();
          }}
        >
          <InvitePanel campaignId={campaignId} isOwner={campaign.isOwner} archived={false} />
        </Popup>
      )}
    </>
  );
}
