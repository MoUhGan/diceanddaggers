'use client';
import { Icon } from '../../../features/ui/icon';
import { Lobby } from './lobby/lobby';

import { type CampaignDetail } from '@vtt/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { roleLabel } from '../../../lib/campaign-labels';
import { callGameApi, GameApiError } from '../../../lib/game-api';
import { YourCharacterCard } from '../../../features/characters/your-character-card';
import { CampaignAbout, STATUS_TEXT, parseDetail } from './campaign-parts';
import { MemberPanel } from './member-panel';

/**
 * Campaign home for players and spectators: their ready check, their character, the members
 * and the rules. The DM's is the Story page (owner request 2026-12-21), so a DM is sent there.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; campaign: CampaignDetail };

export function CampaignHome({ campaignId }: { campaignId: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`);
      setState({ kind: 'ready', campaign: parseDetail(json) });
    } catch (err) {
      setState(
        err instanceof GameApiError && err.failure.status === 404
          ? { kind: 'missing' }
          : { kind: 'error' },
      );
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toStory =
    state.kind === 'ready' &&
    !state.campaign.isLibrary &&
    (state.campaign.myRole === 'dm' || state.campaign.myRole === 'co_dm');
  useEffect(() => {
    if (toStory) router.replace(`/campaigns/${encodeURIComponent(campaignId)}/story`);
  }, [toStory, router, campaignId]);

  if (state.kind === 'loading' || toStory) return <p className="muted">Loading campaign…</p>;
  if (state.kind === 'missing') {
    return (
      <div data-testid="campaign-missing">
        <h1>Campaign not found</h1>
        <p>It may have been deleted, or you are not a member of it.</p>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <div>
        <p role="alert" className="alert">
          Could not load this campaign. Try again shortly.
        </p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const c = state.campaign;
  // The character library is not a table (owner request 2026-11-23).
  if (c.isLibrary) {
    return (
      <p className="muted">
        This is your character library. <Link href="/characters">Go to Your characters</Link>.
      </p>
    );
  }
  return (
    // One screen, no scrolling (owner request 2026-11-20): a top strip and three short panels.
    <div className="home-dash">
      <header className="home-top">
        <div className="home-top-title">
          <h1 data-testid="campaign-title">{c.name}</h1>
          <span className="chip">{roleLabel(c)}</span>
          <span className="chip chip-muted" data-testid="campaign-status">
            {STATUS_TEXT[c.status]}
          </span>
        </div>
        <div className="home-top-actions">
          <Link
            href={`/campaigns/${encodeURIComponent(c.id)}/play`}
            className="button-link primary join-table"
          >
            <Icon name="play" /> Join the table
          </Link>
        </div>
      </header>

      <div className="home-panels">
        <section className="dash-panel" aria-labelledby="ready-panel">
          <h2 id="ready-panel" className="dash-panel-title">
            <Icon name="dice" /> Ready check
          </h2>
          <div className="dash-panel-body">
            <div className="home-ready">
              <Lobby campaignId={c.id} embedded />
            </div>
            {c.myRole === 'player' && <YourCharacterCard campaignId={c.id} />}
          </div>
        </section>

        <section className="dash-panel" aria-labelledby="members-panel">
          <h2 id="members-panel" className="dash-panel-title">
            <Icon name="users" /> Members
          </h2>
          <div className="dash-panel-body">
            <MemberPanel campaignId={c.id} archived={c.status === 'archived'} />
          </div>
        </section>

        <section className="dash-panel" aria-labelledby="overview-heading">
          <h2 id="overview-heading" className="dash-panel-title">
            <Icon name="scroll" /> About
          </h2>
          <div className="dash-panel-body">
            <CampaignAbout campaign={c} />
          </div>
        </section>
      </div>
    </div>
  );
}
