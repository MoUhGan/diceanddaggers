'use client';

import { Icon } from '../ui/icon';
import { CharacterResponse, missingFields, type CharacterSheet } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, GameApiError } from '../../lib/game-api';
import { flushPendingSaves } from '../../lib/pending-saves';
import { FIELD_TEXT } from './character-labels';

/**
 * The ready check at the top of the character page (owner request 2026-11-24), next to the
 * builder button. It reads the sheet as saved; "Mark ready" first saves anything still being
 * typed in ✏️ Edit details, then the server checks what it has stored.
 */
export function ReadyCheck({
  url,
  sheet,
  profile,
  submitAs,
  canSubmit,
  onDone,
}: {
  url: string;
  sheet: CharacterSheet;
  profile: string;
  /** The owner's action: mark ready, or send for review; null = not the owner. */
  submitAs: 'ready' | 'review' | null;
  /** Not locked for this viewer right now. */
  canSubmit: boolean;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const missing = missingFields(profile, sheet);
  const open = sheet.status === 'draft' || sheet.status === 'changes_requested';
  const label = submitAs === 'review' ? 'Submit for DM review' : 'Mark ready';

  const go = async () => {
    setBusy(true);
    setResult(null);
    try {
      await flushPendingSaves();
      const fresh = CharacterResponse.parse((await callGameApi(url)).json).data;
      const version = fresh.view === 'full' ? fresh.sheet.version : sheet.version;
      await callGameApi(`${url}/submit`, {
        method: 'POST',
        headers: { 'if-match': `"${version}"` },
      });
      setResult({
        ok: true,
        text: submitAs === 'review' ? 'Sent to the DM for review.' : 'Marked ready.',
      });
      onDone();
    } catch (err) {
      setResult({
        ok: false,
        text:
          err instanceof GameApiError && err.failure.status === 422
            ? 'Some required fields are still empty.'
            : err instanceof GameApiError
              ? err.failure.message
              : 'Could not reach the game server. Try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  const hint =
    missing.length > 0
      ? 'Fill in everything still needed first.'
      : submitAs === 'ready'
        ? 'Marking it ready lets you play with it.'
        : 'The DM reviews it before you can play.';
  return (
    <div className="char-step" data-testid="ready-check">
      <div className="char-step-text">
        <strong>
          <Icon name="check-circle" /> Ready check
        </strong>
        {missing.length === 0 ? (
          <span className="muted small" data-testid="missing-none">
            Everything required is filled in.
          </span>
        ) : (
          <span className="muted small" data-testid="missing-fields">
            Still needed: {missing.map((f) => FIELD_TEXT[f] ?? f).join(', ')}
          </span>
        )}
      </div>
      {submitAs && canSubmit && open && (
        <button
          type="button"
          className="primary"
          disabled={busy || missing.length > 0}
          onClick={() => void go()}
          title={hint}
        >
          {busy ? 'Submitting…' : label}
        </button>
      )}
      {result && (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={`char-step-result ${result.ok ? 'notice' : 'alert'}`}
        >
          {result.text}
        </p>
      )}
    </div>
  );
}
