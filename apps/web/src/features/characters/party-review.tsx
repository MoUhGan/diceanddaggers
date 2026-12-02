'use client';

import { type CharacterSheet } from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { Icon } from '../ui/icon';
import { CharacterPortrait } from './character-portrait';
import { REVIEWS_CHANGED, useCampaignDetail, useReviewQueue } from './use-review-count';

/**
 * The last decision, kept briefly outside React: a review refreshes the table's access, which
 * can redraw this tab, and the DM should still see what just happened.
 */
const lastDone = new Map<string, { text: string; at: number }>();
const DONE_SHOW_MS = 8000;

/** Checked more often at the table, where the DM waits for players to send their sheets. */
const TABLE_POLL_MS = 20_000;

/**
 * Characters waiting for the DM, on the Table's Party tab (owner request 2026-12-02: when a
 * player joins the table, the DM accepts their character right there). Approve, ask for
 * changes with a note, or reject; the full sheet is one click away. The server checks the
 * reviewer and the exact submitted revision, as on the character page.
 */
export function PartyReview({ campaignId }: { campaignId: string }) {
  const campaign = useCampaignDetail(campaignId);
  const { waiting, reload } = useReviewQueue(campaign, null, TABLE_POLL_MS);
  const [done, setDoneState] = useState<string | null>(() => {
    const d = lastDone.get(campaignId);
    return d && Date.now() - d.at < DONE_SHOW_MS ? d.text : null;
  });
  const setDone = (text: string) => {
    lastDone.set(campaignId, { text, at: Date.now() });
    setDoneState(text);
  };
  useEffect(() => {
    if (!done) return;
    const left = DONE_SHOW_MS - (Date.now() - (lastDone.get(campaignId)?.at ?? 0));
    const t = setTimeout(() => setDoneState(null), Math.max(0, left));
    return () => clearTimeout(t);
  }, [done, campaignId]);
  if (waiting.length === 0 && !done) return null;
  return (
    <section className="party-review" aria-labelledby="party-review-heading">
      <h2 id="party-review-heading" className="small">
        <Icon name="notes" /> Characters to accept{' '}
        {waiting.length > 0 && <span className="review-badge">{waiting.length}</span>}
      </h2>
      {done && (
        <p role="status" className="notice small">
          {done}
        </p>
      )}
      <ul className="plain party-review-list">
        {waiting.map((s) => (
          <ReviewCard
            key={s.id}
            campaignId={campaignId}
            sheet={s}
            onDone={(text) => {
              setDone(text);
              reload();
              window.dispatchEvent(new Event(REVIEWS_CHANGED));
            }}
          />
        ))}
      </ul>
    </section>
  );
}

const DONE = {
  approve: (n: string) => `${n} is approved and can play.`,
  request_changes: (n: string) => `Asked for changes to ${n}. The player sees your note.`,
  reject: (n: string) => `${n} was rejected.`,
} as const;

function ReviewCard({
  campaignId,
  sheet,
  onDone,
}: {
  campaignId: string;
  sheet: CharacterSheet;
  onDone: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Asking for changes or rejecting opens a note box first. */
  const [mode, setMode] = useState<'request_changes' | 'reject' | null>(null);
  const [note, setNote] = useState('');
  const href = `/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(sheet.id)}`;
  const what = [sheet.level ? `Level ${sheet.level}` : null, sheet.speciesLabel, sheet.classLabel]
    .filter(Boolean)
    .join(' ');

  const decide = async (decision: 'approve' | 'request_changes' | 'reject') => {
    if (sheet.submittedRevision === null) return;
    setBusy(true);
    setError(null);
    try {
      await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/review`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            decision,
            revision: sheet.submittedRevision,
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        },
      );
      onDone(DONE[decision](sheet.name || 'The character'));
    } catch (err) {
      setError(describeFailure(err));
      setBusy(false);
    }
  };

  return (
    <li className="party-review-card" data-testid="party-review-card">
      <div className="party-review-who">
        <CharacterPortrait
          campaignId={campaignId}
          portraitAssetId={sheet.portraitAssetId}
          classLabel={sheet.classLabel}
          size={32}
          name={sheet.name}
        />
        <div className="party-review-text">
          <strong>{sheet.name || 'Unnamed character'}</strong>
          <span className="muted small">
            {what || 'No class yet'} · {sheet.ownerDisplayName}
          </span>
        </div>
        <Link href={href} className="party-review-sheet small" target="_blank">
          Sheet <Icon name="external-link" />
        </Link>
      </div>
      {mode && (
        <label className="stack small">
          <span className="muted">
            {mode === 'reject'
              ? 'Rejecting is final: the player cannot edit or play this character. Why? (optional)'
              : 'What should the player change?'}
          </span>
          <textarea
            rows={2}
            maxLength={1000}
            value={note}
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}
      <div className="party-review-actions">
        {mode === null ? (
          <>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void decide('approve')}
            >
              <Icon name="check" /> {busy ? 'Accepting…' : 'Accept'}
            </button>
            <button type="button" disabled={busy} onClick={() => setMode('request_changes')}>
              <Icon name="pencil" /> Changes
            </button>
            <button
              type="button"
              className="subtle-danger"
              disabled={busy}
              onClick={() => setMode('reject')}
            >
              <Icon name="x" /> Reject
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={mode === 'reject' ? 'danger' : 'primary'}
              disabled={busy || (mode === 'request_changes' && !note.trim())}
              onClick={() => void decide(mode)}
            >
              {mode === 'reject' ? 'Confirm reject' : 'Send to player'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode(null);
                setNote('');
              }}
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </li>
  );
}
