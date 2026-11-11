'use client';

import { RedeemInviteResult } from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { authClient } from '../../lib/auth-client';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import {
  clearPendingInvite,
  readPendingInvite,
  savePendingInvite,
  takeCodeFromFragment,
} from '../../lib/pending-invite';
import { ResendVerification } from '../profile/account-actions';

/**
 * Invitation landing page (T1.15). Nothing about the campaign is shown before joining:
 * the server reveals the campaign only to someone who successfully redeems (or is
 * already a member). Joining always takes an explicit click.
 */

type State =
  | { kind: 'checking' }
  | { kind: 'no-invite' }
  | { kind: 'signed-out' }
  | { kind: 'unverified'; email: string }
  | { kind: 'ready' }
  | { kind: 'joining' }
  | { kind: 'done'; result: RedeemInviteResult }
  | { kind: 'invalid'; message: string }
  | { kind: 'error'; message: string };

const ROLE_TEXT = {
  dm: 'Dungeon Master',
  co_dm: 'Co-DM',
  player: 'Player',
  spectator: 'Spectator',
} as const;

export function JoinFlow() {
  const [state, setState] = useState<State>({ kind: 'checking' });
  // One key per opened link: a double click or retry never redeems twice.
  const idemKey = useRef('');

  useEffect(() => {
    const start = () => {
      // A new key per opened link; retries of the same attempt reuse it.
      idemKey.current = crypto.randomUUID();
      const fromLink = takeCodeFromFragment(window.location, window.history);
      if (fromLink) savePendingInvite(fromLink);
      if (!readPendingInvite()) {
        setState({ kind: 'no-invite' });
        return;
      }
      setState({ kind: 'checking' });
      void authClient.getSession().then(({ data }) => {
        if (!data) setState({ kind: 'signed-out' });
        else if (!data.user.emailVerified) setState({ kind: 'unverified', email: data.user.email });
        else setState({ kind: 'ready' });
      });
    };
    start();
    // Opening another (or the same) invitation link while already on /join only changes
    // the fragment — the page does not reload — so start over when it changes.
    window.addEventListener('hashchange', start);
    return () => window.removeEventListener('hashchange', start);
  }, []);

  async function join() {
    const code = readPendingInvite();
    if (!code) {
      setState({ kind: 'no-invite' });
      return;
    }
    setState({ kind: 'joining' });
    try {
      const { json } = await callGameApi('/api/invites/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idemKey.current },
        body: JSON.stringify({ inviteCode: code }),
      });
      clearPendingInvite();
      setState({
        kind: 'done',
        result: RedeemInviteResult.parse((json as { data: unknown }).data),
      });
    } catch (err) {
      if (err instanceof GameApiError && err.failure.code === 'INVITE_INVALID') {
        clearPendingInvite();
        setState({ kind: 'invalid', message: err.failure.message });
      } else if (err instanceof GameApiError && err.failure.code === 'EMAIL_NOT_VERIFIED') {
        const { data } = await authClient.getSession();
        setState({ kind: 'unverified', email: data?.user.email ?? '' });
      } else if (err instanceof GameApiError && err.failure.status === 429) {
        setState({
          kind: 'error',
          message: 'Too many attempts. Wait a few minutes and try again.',
        });
      } else {
        setState({ kind: 'error', message: describeFailure(err) });
      }
    }
  }

  switch (state.kind) {
    case 'checking':
      return <p className="muted">Checking your invitation…</p>;
    case 'no-invite':
      return (
        <div data-testid="join-no-invite">
          <p>There is no invitation to continue. Open the invitation link you were sent.</p>
          <Link href="/campaigns">Go to your campaigns</Link>
        </div>
      );
    case 'signed-out':
      return (
        <div data-testid="join-signed-out">
          <p>You have been invited to a campaign. Sign in or create an account to accept.</p>
          <div className="actions">
            <Link href="/login?next=/join" className="button-link primary">
              Sign in
            </Link>
            <Link href="/register?next=/join" className="button-link">
              Create an account
            </Link>
          </div>
          <p className="muted">Your invitation is kept on this device for one hour.</p>
        </div>
      );
    case 'unverified':
      return (
        <div data-testid="join-unverified">
          <p>
            Confirm your email address before joining. Open the link we emailed you, then come back
            here.
          </p>
          {state.email && <ResendVerification email={state.email} callbackURL="/join" />}
        </div>
      );
    case 'ready':
    case 'joining':
      return (
        <div data-testid="join-ready">
          <p>You have been invited to join a campaign.</p>
          <p className="muted">
            Only join if you trust the person who sent you this link. Your display name will be
            visible to the campaign’s members.
          </p>
          <button
            type="button"
            className="primary"
            disabled={state.kind === 'joining'}
            onClick={() => void join()}
          >
            {state.kind === 'joining' ? 'Joining…' : 'Join campaign'}
          </button>
        </div>
      );
    case 'done':
      return (
        <div data-testid="join-done" role="status">
          <p>
            {state.result.joined ? 'You joined ' : 'You are already a member of '}
            <strong>{state.result.campaignName}</strong> as {ROLE_TEXT[state.result.myRole]}.
          </p>
          {state.result.myRole === 'player' && (
            <>
              <Link
                href={`/campaigns/${state.result.campaignId}/characters`}
                className="button-link primary"
              >
                Create your character
              </Link>{' '}
            </>
          )}
          <Link
            href={`/campaigns/${state.result.campaignId}`}
            className={state.result.myRole === 'player' ? 'button-link' : 'button-link primary'}
          >
            Open campaign
          </Link>
        </div>
      );
    case 'invalid':
      return (
        <div data-testid="join-invalid">
          <p role="alert" className="alert">
            {state.message}
          </p>
          <Link href="/campaigns">Go to your campaigns</Link>
        </div>
      );
    case 'error':
      return (
        <div>
          <p role="alert" className="alert">
            {state.message}
          </p>
          <button type="button" onClick={() => void join()}>
            Try again
          </button>
        </div>
      );
  }
}
