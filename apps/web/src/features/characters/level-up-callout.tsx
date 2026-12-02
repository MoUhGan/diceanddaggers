'use client';

import { Icon } from '../ui/icon';
import { CharacterListResponse, type CharacterSheet } from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { callGameApi } from '../../lib/game-api';
import { LevelUpPanel } from './level-up-panel';

/** How often a player's table checks whether the DM granted a level. */
const POLL_MS = 15_000;

/** This player's chosen character here, or null (also null on any failure). */
async function loadMine(campaignId: string): Promise<CharacterSheet | null> {
  const { json } = await callGameApi(
    `/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`,
  );
  const mine = CharacterListResponse.parse(json)
    .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
    .filter((s) => s.isSelected && s.status !== 'retired');
  return mine[0] ?? null;
}

/**
 * "Level up!" at the table (owner request 2026-12-02): when the DM grants a milestone level,
 * the player sees it on their Party tab and takes the level in a pop-up, without leaving the
 * game. Checked on load, when the window regains focus and every few seconds. Presentation
 * only: the server checks the grant and every choice on the level-up itself.
 */
export function LevelUpCallout({ campaignId }: { campaignId: string }) {
  const [sheet, setSheet] = useState<CharacterSheet | null>(null);
  const [open, setOpen] = useState(false);

  const check = useCallback(async () => {
    try {
      setSheet(await loadMine(campaignId));
    } catch {
      // Keep what we had; the next check tries again.
    }
  }, [campaignId]);

  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [check]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const ready = !!sheet?.levelUpTo && sheet.levelUpTo > (sheet.level ?? 1);
  return (
    <>
      {ready && sheet && (
        <button
          type="button"
          className="level-up-callout"
          onClick={() => setOpen(true)}
          data-testid="level-up-callout"
        >
          <Icon name="upload" />
          <span>
            <strong>Level up!</strong>
            <span className="small">
              {sheet.name} can go to level {(sheet.level ?? 1) + 1}
              {(sheet.levelUpTo ?? 0) > (sheet.level ?? 1) + 1 ? ` (up to ${sheet.levelUpTo})` : ''}
              .
            </span>
          </span>
        </button>
      )}
      {open &&
        sheet &&
        createPortal(
          <div className="notice-backdrop sheet-modal-backdrop" onClick={() => setOpen(false)}>
            <div
              className="sheet-modal level-up-modal"
              role="dialog"
              aria-modal="true"
              aria-label={`Level up ${sheet.name}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-modal-bar">
                <button
                  type="button"
                  className="small"
                  aria-label="Close"
                  onClick={() => setOpen(false)}
                >
                  <Icon name="x" /> Close
                </button>
              </div>
              <LevelUpPanel
                campaignId={campaignId}
                sheet={sheet}
                canLevel
                onDone={() => void check()}
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
