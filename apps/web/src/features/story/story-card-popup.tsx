'use client';

import { StoryCardsResponse, type StoryCard } from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { Icon } from '../ui/icon';

/** How often a table checks for story cards from the DM. */
const POLL_MS = 8_000;

/**
 * Story cards (owner request 2026-12-02): a new chapter's title, or narration the DM reads out,
 * in the middle of every screen at the table. The server keeps each card for a day until this
 * person presses Continue, so someone who stepped away still sees it. Several show in order.
 */
export function StoryCardPopup({ campaignId }: { campaignId: string }) {
  const [cards, setCards] = useState<StoryCard[]>([]);
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/story/cards`;

  const check = useCallback(async () => {
    try {
      const { json } = await callGameApi(base);
      const fresh = StoryCardsResponse.parse(json).data;
      setCards((was) => {
        const shown = was[0];
        const rest = fresh.filter((c) => c.id !== shown?.id);
        return shown && fresh.some((c) => c.id === shown.id) ? [shown, ...rest] : fresh;
      });
    } catch {
      // Keep what we had; the next check tries again.
    }
  }, [base]);

  useEffect(() => {
    void check();
    const timer = window.setInterval(() => void check(), POLL_MS);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [check]);

  const current = cards[0];
  const close = () => {
    if (!current) return;
    setCards((was) => was.filter((c) => c.id !== current.id));
    void callGameApi(`${base}/seen`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [current.id] }),
    }).catch(() => undefined);
  };

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!current) return null;
  const chapter = current.kind === 'chapter';
  return (
    <div className="tale-card-wrap">
      <div
        key={current.id}
        className={`tale-card${chapter ? ' tale-card-chapter' : ''}`}
        role="alertdialog"
        aria-labelledby="tale-card-h"
        data-testid="tale-card"
      >
        <p className="tale-card-icon" aria-hidden="true">
          <Icon name={chapter ? 'book' : 'scroll'} />
        </p>
        {chapter ? (
          <>
            <p className="tale-card-kicker">A new chapter begins</p>
            <h2 id="tale-card-h">{current.title || 'The next chapter'}</h2>
          </>
        ) : (
          <h2 id="tale-card-h" className="tale-card-kicker">
            {current.title || 'The story continues'}
          </h2>
        )}
        {current.text && <p className="tale-card-text">{current.text}</p>}
        <button type="button" className="primary" onClick={close} autoFocus>
          Continue {cards.length > 1 ? `(${cards.length - 1} more)` : ''}
        </button>
      </div>
    </div>
  );
}
