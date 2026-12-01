'use client';

import { Icon } from '../ui/icon';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';

/**
 * Delete a character for good (owner request 2026-11-18) — drafts or finished ones. Its
 * owner or the DM. Asks for confirmation first; the server re-checks everything.
 */
export function DeleteCharacter({
  campaignId,
  actorId,
  name,
  version,
  compact = false,
}: {
  /** One button among the other character options; the confirmation opens below. */
  compact?: boolean;
  campaignId: string;
  actorId: string;
  name: string;
  version: number;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}`,
        { method: 'DELETE', headers: { 'if-match': `"${version}"` } },
      );
      router.push(`/campaigns/${encodeURIComponent(campaignId)}/characters?deleted=1`);
    } catch (err) {
      setError(
        err instanceof GameApiError && err.failure.status === 412
          ? 'This character changed meanwhile. Reload the page and try again.'
          : describeFailure(err),
      );
      setBusy(false);
    }
  };

  return (
    <section
      className={compact ? `sheet-action${asking ? ' sheet-action-wide' : ''}` : 'card stack'}
      aria-labelledby={compact ? undefined : 'delete-character-heading'}
      aria-label={compact ? 'Delete character' : undefined}
    >
      {!compact && (
        <h2 id="delete-character-heading" className="small">
          Delete character
        </h2>
      )}
      {!asking ? (
        <div className="row">
          <button type="button" className="danger" onClick={() => setAsking(true)}>
            {compact ? (
              <>
                <Icon name="trash" /> Delete…
              </>
            ) : (
              `Delete ${name}…`
            )}
          </button>
        </div>
      ) : (
        <div role="alertdialog" aria-labelledby="delete-character-text" className="confirm">
          <p id="delete-character-text">
            Delete <strong>{name}</strong> for good? Its sheet, level-ups and uploaded PDF are
            removed and <strong>this cannot be undone</strong>. Its tokens stay on the map without a
            character.
          </p>
          <div className="actions">
            <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
              {busy ? 'Deleting…' : 'Yes, delete this character'}
            </button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </section>
  );
}
