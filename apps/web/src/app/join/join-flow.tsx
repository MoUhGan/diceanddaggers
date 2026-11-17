'use client';

import { INVITE_CODE_RE, RedeemInviteResult } from '@vtt/shared';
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
  const startRef = useRef<() => void>(() => undefined);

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
    startRef.current = start;
    start();
    // Opening another (or the same) invitation link while already on /join only changes
    // the fragment — the page does not reload — so start over when it changes.
    window.addEventListener('hashchange', start);
    return () => window.removeEventListener('hashchange', start);
  }, []);

  // While waiting for email confirmation (which may happen in another window), re-check
  // every few seconds and whenever this tab comes back into view.
  useEffect(() => {
    if (state.kind !== 'unverified') return;
    // Quiet check: only move on (via the normal start) once the address is verified.
    const check = () =>
      void authClient
        .getSession()
        .then(({ data }) => {
          if (data?.user.emailVerified) startRef.current();
        })
        .catch(() => undefined);
    const timer = setInterval(check, 4000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [state.kind]);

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
          <CodeEntry onCode={() => startRef.current()} />
          <p className="small muted">
            <Link href="/campaigns">Go to your campaigns</Link>
          </p>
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
          <p className="small muted" role="status">
            Waiting for confirmation… this page continues by itself once you have clicked the link.
          </p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => startRef.current()}>
              I’ve verified — continue
            </button>
          </div>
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

/**
 * Join by typing or pasting a campaign invite code (or the whole invitation link). The code
 * is kept like a link's code (browser storage, at most an hour) and redeemed the same way.
 */
function CodeEntry({ onCode }: { onCode: () => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const raw = value.trim();
    const code = (raw.includes('#') ? raw.slice(raw.lastIndexOf('#') + 1) : raw).trim();
    if (!INVITE_CODE_RE.test(code) || !savePendingInvite(code)) {
      setError('That is not a valid invite code. Copy the whole code (or link) from your DM.');
      return;
    }
    setError(null);
    onCode();
  };
  return (
    <form
      className="stack"
      data-testid="join-code-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h1>Join a campaign</h1>
      <p>Paste the invite code (or invitation link) your DM gave you.</p>
      <label className="field">
        <span>Invite code</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="e.g. Xy3k…"
          data-testid="join-code-input"
        />
      </label>
      <div className="actions">
        <button type="submit" className="primary" disabled={!value.trim()}>
          Continue
        </button>
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </form>
  );
}
