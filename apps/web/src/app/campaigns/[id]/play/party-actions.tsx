'use client';

import { type MemberSummary } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../../../features/ui/icon';
import { callGameApi, describeFailure } from '../../../../lib/game-api';

/**
 * Leaving the table (owner request 2026-12-02), on a Party row.
 * - A player, on their own row: "Leave the table" puts their character aside (it stays on its
 *   sheet); they can choose it, or another, again.
 * - The DM side, on a player's row (⋯): send the character away (same thing, for them), or remove
 *   the player from the campaign. The server checks every action again.
 */
export function PartyRowActions({
  campaignId,
  member,
  characterName,
  dmSide,
  onChanged,
  onError,
}: {
  campaignId: string;
  member: MemberSummary;
  /** The character this player has chosen for the table, if any. */
  characterName: string | null;
  dmSide: boolean;
  onChanged: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [confirm, setConfirm] = useState<'leave' | 'send' | 'remove' | null>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const mine = member.isSelf && member.role === 'player';
  const canSend = dmSide && !member.isSelf && member.role === 'player' && !!characterName;
  const canRemove = dmSide && !member.isSelf && member.canManage && !!member.admin;
  if (!(mine && characterName) && !canSend && !canRemove) return null;

  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/members/${encodeURIComponent(member.profileId)}`;
  const run = async (what: 'leave' | 'send' | 'remove') => {
    setBusy(true);
    try {
      if (what === 'remove') {
        await callGameApi(base, {
          method: 'DELETE',
          headers: { 'if-match': `"${member.admin?.version}"` },
        });
        onChanged(`${member.displayName} was removed from the campaign.`);
      } else {
        await callGameApi(`${base}/leave-table`, { method: 'POST' });
        onChanged(
          what === 'leave'
            ? `${characterName} left the table. Choose a character to come back.`
            : `${characterName} left the table. ${member.displayName} can choose a character again.`,
        );
      }
      setConfirm(null);
    } catch (err) {
      onError(describeFailure(err));
    } finally {
      setBusy(false);
    }
  };

  if (confirm) {
    const text = {
      leave: `Leave the table? ${characterName} stays on your sheet; you can choose a character again.`,
      send: `Send ${characterName} away? The character stays on its sheet; ${member.displayName} picks again.`,
      remove: `Remove ${member.displayName} from the campaign? They need a new invitation to come back.`,
    }[confirm];
    return (
      <div className="party-confirm" role="group" aria-label="Confirm">
        <span className="small">{text}</span>
        <div className="party-confirm-actions">
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => void run(confirm)}
          >
            {busy ? 'Working…' : confirm === 'remove' ? 'Remove' : 'Yes, leave'}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirm(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  if (mine) {
    return (
      <button
        type="button"
        className="party-leave"
        onClick={() => setConfirm('leave')}
        title="Put your character aside and step away from the table"
      >
        <Icon name="away" /> Leave the table
      </button>
    );
  }

  return (
    <div className="party-more" ref={boxRef}>
      <button
        type="button"
        className="party-more-button"
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-label={`Options for ${member.displayName}`}
        onClick={() => setMenu((m) => !m)}
      >
        <Icon name="more" />
      </button>
      {menu && (
        <div className="party-more-menu" role="menu">
          {canSend && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                setConfirm('send');
              }}
            >
              <Icon name="away" /> Send character away
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              role="menuitem"
              className="danger-text"
              onClick={() => {
                setMenu(false);
                setConfirm('remove');
              }}
            >
              <Icon name="x" /> Remove player
            </button>
          )}
        </div>
      )}
    </div>
  );
}
