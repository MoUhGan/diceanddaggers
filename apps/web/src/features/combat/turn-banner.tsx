'use client';

import type { CombatView } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';

/**
 * Whose turn it is, announced (owner request 2026-11-18: "Timmy's turn to roll"). When the
 * turn passes, a banner sweeps across everyone's screen; the player whose turn it is gets
 * "Your turn"; a player the DM asks for a roll gets "Your roll". Only what this viewer may
 * already see (a hidden monster's turn is never announced to players).
 */
type Banner = { key: number; title: string; sub: string; mine: boolean };

export function TurnBanner({ combat }: { combat: CombatView | null }) {
  const [banner, setBanner] = useState<Banner | null>(null);
  const last = useRef<{ active: string | null; requests: Set<string> } | null>(null);

  useEffect(() => {
    const active = combat?.activeCombatantId ?? null;
    const requests = new Set(
      (combat?.combatants ?? []).flatMap((c) =>
        c.isMine && c.rollRequest ? [`${c.id}:${c.rollRequest.label}`] : [],
      ),
    );
    const before = last.current;
    last.current = { active, requests };
    if (!combat || !before) return;
    let next: Omit<Banner, 'key'> | null = null;
    if (active && active !== before.active) {
      const c = combat.combatants.find((x) => x.id === active);
      if (c) {
        next = c.isMine
          ? { title: `Your turn, ${c.name}!`, sub: `Round ${combat.round}`, mine: true }
          : { title: `${c.name}'s turn`, sub: `Round ${combat.round}`, mine: false };
      }
    }
    const asked = [...requests].find((r) => !before.requests.has(r));
    if (asked) {
      const [id, label] = [asked.slice(0, asked.indexOf(':')), asked.slice(asked.indexOf(':') + 1)];
      const c = combat.combatants.find((x) => x.id === id);
      next = {
        title: `Your roll: ${label}`,
        sub: `The DM asks ${c?.name ?? 'you'} to roll`,
        mine: true,
      };
    }
    if (!next) return;
    const key = Date.now();
    setBanner({ ...next, key });
    // Not cleared on the next combat update (an HP change must not keep the banner up).
    window.setTimeout(() => setBanner((b) => (b?.key === key ? null : b)), 2600);
  }, [combat]);

  if (!banner) return null;
  return (
    <div
      key={banner.key}
      className={`turn-banner${banner.mine ? ' mine' : ''}`}
      role="status"
      aria-live="assertive"
    >
      <span className="turn-banner-title">{banner.title}</span>
      <span className="turn-banner-sub">{banner.sub}</span>
    </div>
  );
}
