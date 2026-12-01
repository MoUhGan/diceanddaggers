'use client';

import { Icon } from '../ui/icon';
import { CharacterFile } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * "⬇ Download character" (owner request 2026-11-24): the whole character as a file the player
 * keeps — a backup, or a way to bring it anywhere with "⇪ Import" in Your characters.
 */
export function DownloadCharacter({
  campaignId,
  actorId,
  name,
  compact = false,
}: {
  compact?: boolean;
  campaignId: string;
  actorId: string;
  name: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}/export`,
      );
      const file = CharacterFile.parse((json as { data: unknown }).data);
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const safe = name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'character';
      a.download = `${safe}.character.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={compact ? 'sheet-action' : 'stack'}>
      <p>
        <button
          type="button"
          onClick={() => void download()}
          disabled={busy}
          title="A file you keep. Bring it back any time with Import in Your characters."
        >
          {busy ? (
            'Preparing…'
          ) : (
            <>
              <Icon name="download" /> Download character
            </>
          )}
        </button>
        {!compact && (
          <>
            {' '}
            <span className="muted small">
              A file you keep. Bring it back any time with <Icon name="bring-in" /> Import in Your
              characters.
            </span>
          </>
        )}
      </p>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </div>
  );
}
