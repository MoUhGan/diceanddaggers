'use client';

import { LootNoticesResponse, type LootNotice } from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { Icon } from '../ui/icon';

/** How often a player's table checks for gifts from the DM. */
const POLL_MS = 10_000;

/**
 * "The DM gave you …" (owner request 2026-12-02): a pop-up in the middle of the player's
 * screen when the DM puts an item or coins in their character's backpack. The server keeps
 * each gift until the player presses OK, so one given while they were away shows when they
 * come back. Several gifts show one after another.
 */
export function GiftPopup({ campaignId }: { campaignId: string }) {
  const [notices, setNotices] = useState<LootNotice[]>([]);
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/loot/notices`;

  const check = useCallback(async () => {
    try {
      const { json } = await callGameApi(base);
      const fresh = LootNoticesResponse.parse(json).data;
      // Keep the one on screen first; add any new ones after it.
      setNotices((was) => {
        const shown = was[0];
        const rest = fresh.filter((n) => n.id !== shown?.id);
        return shown && fresh.some((n) => n.id === shown.id) ? [shown, ...rest] : fresh;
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

  const current = notices[0];
  const ok = () => {
    if (!current) return;
    setNotices((was) => was.filter((n) => n.id !== current.id));
    void callGameApi(`${base}/seen`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [current.id] }),
    }).catch(() => undefined);
  };

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') ok();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!current) return null;
  return (
    <div className="gift-pop-wrap">
      <div
        key={current.id}
        className="gift-pop"
        role="alertdialog"
        aria-labelledby="gift-pop-h"
        data-testid="gift-popup"
      >
        <p className="gift-pop-icon" aria-hidden="true">
          <Icon name="gift" />
        </p>
        <h2 id="gift-pop-h">You received a gift!</h2>
        <p className="gift-pop-what">{current.text}</p>
        <p className="muted small">
          It is in {current.characterName}&rsquo;s backpack.
          {notices.length > 1 ? ` (${notices.length - 1} more)` : ''}
        </p>
        <button type="button" className="primary" onClick={ok} autoFocus>
          OK
        </button>
      </div>
    </div>
  );
}
