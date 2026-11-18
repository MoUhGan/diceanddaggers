'use client';

import {
  CampaignDetail,
  CharacterReadinessResponse,
  type CharacterReadiness,
  type ReadinessRow,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BLOCKER_TEXT, STATUS_TEXT } from '../../../../features/characters/character-labels';
import { callGameApi, GameApiError } from '../../../../lib/game-api';

/**
 * The lobby (T2.13; UI_UX_SPEC.md §4 route `/campaigns/[id]/lobby`): is everyone ready?
 * Reachable before anyone is eligible. A player sees their own readiness and the one next
 * step; the DM (and co-DMs who review or manage characters) see the whole roster; everyone
 * else sees only who is ready. All of it comes from the server's single eligibility rule.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; campaign: CampaignDetail; readiness: CharacterReadiness };

/**
 * The ready check. Since 2026-11-18 (owner: one campaign home) it sits inside the campaign's
 * Overview page (`embedded`); /lobby redirects there.
 */
export function Lobby({
  campaignId,
  embedded = false,
}: {
  campaignId: string;
  embedded?: boolean;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;

  const load = useCallback(async () => {
    try {
      const [c, r] = await Promise.all([
        callGameApi(base),
        callGameApi(`${base}/character-readiness`),
      ]);
      setState({
        kind: 'ready',
        campaign: CampaignDetail.parse((c.json as { data: unknown }).data),
        readiness: CharacterReadinessResponse.parse(r.json).data,
      });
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

  if (state.kind === 'loading') return <p className="muted">Loading the lobby…</p>;
  if (state.kind === 'missing') {
    return (
      <div>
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
          Could not load the lobby. Try again shortly.
        </p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const c = state.campaign;
  const r = state.readiness;
  const root = `/campaigns/${encodeURIComponent(c.id)}`;
  return (
    <>
      {embedded ? (
        <h2 className="home-section-title">Ready check</h2>
      ) : (
        <>
          <nav aria-label="Breadcrumb" className="breadcrumbs">
            <Link href="/campaigns">Campaigns</Link> / <Link href={root}>{c.name}</Link> /{' '}
            <span aria-current="page">Lobby</span>
          </nav>
          <h1>Lobby</h1>
        </>
      )}
      <p className="muted">
        {r.requiredBeforePlay
          ? r.approvalRequired
            ? 'Players need a character the DM has approved before joining the game.'
            : 'Players need a character marked ready before joining the game.'
          : 'Players can join the game without a finished character.'}
      </p>

      <YouCard campaignRoot={root} role={c.myRole} readiness={r} />

      {r.view === 'manager' ? (
        <Roster root={root} players={r.players} />
      ) : (
        <section className="card" aria-labelledby="party-ready-heading">
          <h2 id="party-ready-heading">Who is ready</h2>
          {r.party.length === 0 ? (
            <p className="muted">No other players yet.</p>
          ) : (
            <ul className="plain stack" data-testid="party-readiness">
              {r.party.map((p) => (
                <li key={p.displayName} data-ready={p.eligible}>
                  {p.displayName} — {p.eligible ? 'Ready' : 'Not ready yet'}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <p>
        <Link href={`${root}/play`} className="button-link primary">
          Go to the table
        </Link>
      </p>
    </>
  );
}

function YouCard({
  campaignRoot,
  role,
  readiness,
}: {
  campaignRoot: string;
  role: CampaignDetail['myRole'];
  readiness: CharacterReadiness;
}) {
  const me = readiness.view === 'member' ? readiness.me : null;
  if (role !== 'player') {
    return (
      <section className="card" aria-labelledby="you-heading" data-testid="lobby-you">
        <h2 id="you-heading">You</h2>
        <p>
          {role === 'spectator'
            ? 'You are watching this campaign, so you do not need a character.'
            : 'You run the game, so you do not need a character.'}
        </p>
      </section>
    );
  }
  if (!me) return null;
  const b = me.blocker ? BLOCKER_TEXT[me.blocker] : null;
  const href =
    b?.action === 'sheet' && me.selectedActor
      ? `${campaignRoot}/characters/${me.selectedActor.id}`
      : `${campaignRoot}/characters`;
  return (
    <section
      className="card"
      aria-labelledby="you-heading"
      data-testid="lobby-you"
      data-eligible={me.eligible}
    >
      <h2 id="you-heading">You</h2>
      {me.selectedActor && (
        <p>
          Playing <strong>{me.selectedActor.name}</strong>{' '}
          <span className="chip">{STATUS_TEXT[me.selectedActor.status]}</span>
        </p>
      )}
      {me.eligible ? (
        <p data-testid="lobby-you-status">
          You are ready to play.
          {me.viaWaiver && ' The DM is letting you play before your character is finished.'}
        </p>
      ) : (
        <>
          <p data-testid="lobby-you-status">{b?.text}</p>
          {b?.actionText && (
            <Link href={href} className="button-link">
              {b.actionText}
            </Link>
          )}
        </>
      )}
    </section>
  );
}

function Roster({ root, players }: { root: string; players: ReadinessRow[] }) {
  return (
    <section className="card" aria-labelledby="roster-heading">
      <h2 id="roster-heading">Players</h2>
      {players.length === 0 ? (
        <p className="muted">No players have joined yet.</p>
      ) : (
        <table className="roster" data-testid="readiness-roster">
          <thead>
            <tr>
              <th scope="col">Player</th>
              <th scope="col">Character</th>
              <th scope="col">Ready to play</th>
            </tr>
          </thead>
          <tbody>
            {players.map((p) => (
              <tr key={p.profileId} data-profile-id={p.profileId} data-eligible={p.eligible}>
                <td>{p.displayName}</td>
                <td>
                  {p.selectedActor ? (
                    <>
                      <Link href={`${root}/characters/${p.selectedActor.id}`}>
                        {p.selectedActor.name}
                      </Link>{' '}
                      <span className="chip">{STATUS_TEXT[p.selectedActor.status]}</span>
                    </>
                  ) : (
                    <span className="muted">
                      {p.ownCharacters > 0 ? 'None chosen yet' : 'No character yet'}
                    </span>
                  )}
                </td>
                <td>
                  {p.eligible ? 'Yes' : 'Not yet'}
                  {p.waiver && (
                    <span className="muted small">
                      {' '}
                      (waiver until{' '}
                      <time dateTime={p.waiver.expiresAt}>
                        {new Date(p.waiver.expiresAt).toLocaleDateString()}
                      </time>
                      )
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
