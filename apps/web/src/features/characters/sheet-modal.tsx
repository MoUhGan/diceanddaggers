'use client';

import { Icon } from '../ui/icon';
import { CharacterListResponse, type CharacterSheet } from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { callGameApi } from '../../lib/game-api';
import { SheetView } from './sheet-view';

/**
 * The full character sheet as a pop-up over the table (owner request 2026-11-22), so a
 * player never has to leave the game to read it. Rendered on <body> so it shows whichever
 * side tab opened it. Escape or a click outside closes it.
 */
export function SheetModal({
  sheet,
  campaignId,
  onClose,
  onSheet,
}: {
  sheet: CharacterSheet;
  campaignId: string;
  onClose: () => void;
  onSheet?: (s: CharacterSheet) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="notice-backdrop sheet-modal-backdrop" onClick={onClose}>
      <div
        className="sheet-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${sheet.name}'s character sheet`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-modal-bar">
          <Link
            className="small"
            href={`/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(sheet.id)}`}
            title="Open the sheet on its own page (edit, level up, PDF)"
          >
            Open the full page <Icon name="external-link" />
          </Link>
          <button type="button" className="small" aria-label="Close the sheet" onClick={onClose}>
            <Icon name="x" /> Close
          </button>
        </div>
        <SheetView
          sheet={sheet}
          campaignId={campaignId}
          canEdit
          wishMode="owner"
          {...(onSheet ? { onSheet } : {})}
        />
      </div>
    </div>,
    document.body,
  );
}

/** "📜 My sheet": loads the character this player plays here and opens it as a pop-up. */
export function MySheetButton({ campaignId }: { campaignId: string }) {
  const [sheet, setSheet] = useState<CharacterSheet | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const openSheet = async () => {
    setError(false);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`,
      );
      const mine = CharacterListResponse.parse(json)
        .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
        .filter((s) => s.isSelected && s.status !== 'retired');
      if (!mine[0]) {
        setError(true);
        return;
      }
      setSheet(mine[0]);
      setOpen(true);
    } catch {
      setError(true);
    }
  };
  return (
    <>
      <button type="button" className="my-sheet-btn" onClick={() => void openSheet()}>
        <Icon name="scroll" /> My sheet
      </button>
      {error && (
        <p className="muted small">Choose the character you play on the Characters page.</p>
      )}
      {open && sheet && (
        <SheetModal
          sheet={sheet}
          campaignId={campaignId}
          onClose={() => setOpen(false)}
          onSheet={setSheet}
        />
      )}
    </>
  );
}
