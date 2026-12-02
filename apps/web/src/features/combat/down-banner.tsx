'use client';

import type { CombatView } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/icon';

type Down = { key: string; by: string; with: string; target: string };

/** How long each pop-up stays: pops in, holds 5 seconds, fades out (owner request 2026-12-02). */
export const DOWN_BANNER_MS = 6000;

/**
 * "gward downed Specter" as a pop-up in the middle of every screen when an attack or spell drops an
 * enemy to 0 HP (owner request 2026-12-02). Driven by the battle log this viewer receives, so
 * a hidden creature's fall (a DM-only line) only shows on the DM's screen. Lines already in
 * the log when the table opens are not replayed; several at once show one after another.
 */
export function DownBanner({
  log,
  colors,
}: {
  log: CombatView['log'] | null | undefined;
  colors?: ReadonlyMap<string, string>;
}) {
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<Down[]>([]);

  useEffect(() => {
    // No fight loaded yet: wait, so a fight already running is not replayed when it arrives.
    if (!log) return;
    const lines = log;
    if (seen.current === null) {
      // First look: everything already there is old news.
      seen.current = new Set(lines.map((l) => l.id));
      return;
    }
    const fresh: Down[] = [];
    // The log is newest first: walk it oldest first so banners keep the order things happened.
    for (const l of [...lines].reverse()) {
      if (seen.current.has(l.id)) continue;
      seen.current.add(l.id);
      if (l.down) fresh.push({ key: l.id, ...l.down });
    }
    if (fresh.length) setQueue((q) => [...q, ...fresh]);
  }, [log]);

  const current = queue[0];
  useEffect(() => {
    if (!current) return;
    const t = window.setTimeout(() => setQueue((q) => q.slice(1)), DOWN_BANNER_MS);
    return () => window.clearTimeout(t);
  }, [current]);

  if (!current) return null;
  const name = (n: string) => (
    <strong className="down-banner-name" style={{ color: colors?.get(n) }}>
      {n}
    </strong>
  );
  return (
    <div className="down-banner-wrap" aria-live="assertive">
      <div key={current.key} className="down-banner" role="status" data-testid="down-banner">
        <Icon name="skull" />
        <span>
          {name(current.by)} downed {name(current.target)}
          {current.with ? <span className="down-banner-with"> with {current.with}</span> : null}!
        </span>
      </div>
    </div>
  );
}
