'use client';

import { Icon } from '../ui/icon';
import { GrantMilestoneResponse } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * DM button: let every player's character below this level level up to it (milestone
 * leveling). Players then see "Ready to level up" on their character.
 */
export function MilestoneButton({ campaignId, level }: { campaignId: string; level: number }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const grant = async () => {
    if (!window.confirm(`Let the party level up to level ${level}?`)) return;
    setBusy(true);
    setNote(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/milestone`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ level }),
        },
      );
      const names = GrantMilestoneResponse.parse(json).data.characters;
      setNote({
        ok: true,
        text: names.length
          ? `Ready to level up to ${level}: ${names.join(', ')}. Players see “Level up!” on their Party tab.`
          : `Everyone is already at level ${level} or higher.`,
      });
    } catch (err) {
      setNote({ ok: false, text: describeFailure(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="milestone">
      <button
        type="button"
        disabled={busy}
        onClick={() => void grant()}
        data-testid="grant-milestone"
      >
        <Icon name="upload" /> Level the party to {level}
      </button>
      {note && (
        <span
          role={note.ok ? 'status' : 'alert'}
          className={`small ${note.ok ? 'muted' : 'alert'}`}
        >
          {' '}
          {note.text}
        </span>
      )}
    </span>
  );
}

/** DM: pick a level and grant it (milestone leveling outside the story's chapter milestones). */
export function MilestoneControl({ campaignId }: { campaignId: string }) {
  const [level, setLevel] = useState(2);
  return (
    <div className="row small" aria-label="Milestone level">
      <label>
        Party level{' '}
        <input
          type="number"
          min={2}
          max={20}
          value={level}
          style={{ width: '4rem' }}
          onChange={(e) =>
            setLevel(Math.max(2, Math.min(20, Math.trunc(Number(e.target.value)) || 2)))
          }
        />
      </label>
      <MilestoneButton campaignId={campaignId} level={level} />
    </div>
  );
}
