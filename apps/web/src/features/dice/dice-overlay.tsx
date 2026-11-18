'use client';

import type { RollEntry } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import { DieFace, RollCard, type Roll } from './roll-card';

/**
 * Rolls as they happen (owner request 2026-11-18): the dice tumble on screen, land on the
 * server's faces, then the result pops up for a few seconds. Only rolls this viewer is
 * already allowed to see arrive here. Each person can turn the tumbling off (kept in this
 * browser); the pop-up still shows.
 */

const KEY = 'vtt.diceAnimation';
export function diceAnimationOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}
export function setDiceAnimation(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // private mode: the default (on) stays
  }
}

const TUMBLE_MS = 950;
const SHOW_MS = 4200;
type Live = { roll: RollEntry; landed: boolean; key: number };

export function DiceOverlay({
  rolls,
  viewerProfileId,
  onRoll,
}: {
  rolls: readonly RollEntry[];
  viewerProfileId: string | null;
  onRoll?: Roll | undefined;
}) {
  const seen = useRef<Set<string> | null>(null);
  const [live, setLive] = useState<Live[]>([]);
  const [, tick] = useState(0);

  useEffect(() => {
    // The first list is history: remember it without animating.
    if (seen.current === null) {
      seen.current = new Set(rolls.map((r) => r.id));
      return;
    }
    const unseen = rolls.filter((r) => !seen.current?.has(r.id));
    for (const r of unseen) seen.current.add(r.id);
    // History that loads late is not news: only rolls from the last few seconds animate.
    const fresh = unseen.filter((r) => Math.abs(Date.now() - Date.parse(r.createdAt)) < 15_000);
    if (!fresh.length) return;
    const animate = diceAnimationOn();
    const items = fresh.slice(0, 3).map((roll) => ({ roll, landed: !animate, key: Math.random() }));
    setLive((l) => [...items, ...l].slice(0, 3));
    for (const it of items) {
      if (animate) {
        window.setTimeout(
          () => setLive((l) => l.map((x) => (x.key === it.key ? { ...x, landed: true } : x))),
          TUMBLE_MS,
        );
      }
      window.setTimeout(
        () => setLive((l) => l.filter((x) => x.key !== it.key)),
        (animate ? TUMBLE_MS : 0) + SHOW_MS,
      );
    }
  }, [rolls]);

  // While anything is tumbling, flicker random faces.
  const tumbling = live.some((x) => !x.landed);
  useEffect(() => {
    if (!tumbling) return;
    const id = window.setInterval(() => tick((n) => n + 1), 70);
    return () => window.clearInterval(id);
  }, [tumbling]);

  if (!live.length) return null;
  return (
    <div className="dice-overlay" aria-live="polite">
      {live.map(({ roll, landed, key }) =>
        landed ? (
          <div key={key} className="dice-toast">
            <RollCard roll={roll} viewerProfileId={viewerProfileId} onRoll={onRoll} />
          </div>
        ) : (
          <div
            key={key}
            className="dice-tumble"
            aria-label={`${roll.rolledBy.displayName} is rolling`}
          >
            {roll.terms
              .flatMap((t) => (t.kind === 'dice' ? t.faces.map(() => t.sides) : []))
              .slice(0, 10)
              .map((sides, i) => (
                <DieFace
                  key={i}
                  sides={sides}
                  rolling
                  value={1 + Math.floor(Math.random() * sides)}
                  style={{ animationDelay: `${i * 60}ms` }}
                />
              ))}
          </div>
        ),
      )}
    </div>
  );
}
