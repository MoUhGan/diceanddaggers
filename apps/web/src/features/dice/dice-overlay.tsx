'use client';

import type { RollEntry } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import type { DiceStage, ThrownDie } from './dice3d/stage';
import { RollCard, type ApplyRoll, type Roll } from './roll-card';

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
/** Throw a handful of dice on this screen only, to see them (no roll is made). */
export function previewDice(): void {
  window.dispatchEvent(new Event(PREVIEW_EVENT));
}
const PREVIEW_EVENT = 'vtt:dice-preview';

export function setDiceAnimation(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // private mode: the default (on) stays
  }
}

const SHOW_MS = 4200;
type Live = { roll: RollEntry; landed: boolean; key: number };
type Stage = DiceStage;

/** Real 3D dice need WebGL and someone who has not asked for less motion. */
function can3d(): boolean {
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

export function DiceOverlay({
  rolls,
  viewerProfileId,
  onRoll,
  onApply,
}: {
  onApply?: ApplyRoll | undefined;
  rolls: readonly RollEntry[];
  viewerProfileId: string | null;
  onRoll?: Roll | undefined;
}) {
  const seen = useRef<Set<string> | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const stage = useRef<Stage | null>(null);
  // Rolls wait their turn so each one gets its own throw.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [live, setLive] = useState<Live[]>([]);

  useEffect(
    () => () => {
      stage.current?.dispose();
      stage.current = null;
    },
    [],
  );

  useEffect(() => {
    const show = () => {
      const pick = (sides: number) => 1 + Math.floor(Math.random() * sides);
      const dice: ThrownDie[] = [
        { kind: 'd20', value: pick(20) },
        { kind: 'd12', value: pick(12) },
        { kind: 'd10', value: pick(10) },
        { kind: 'd8', value: pick(8) },
        { kind: 'd6', value: pick(6) },
        { kind: 'd4', value: pick(4) },
      ];
      queue.current = queue.current.then(async () => {
        try {
          if (!stage.current && canvas.current) {
            const { DiceStage } = await import('./dice3d/stage');
            if (canvas.current) stage.current = new DiceStage(canvas.current);
          }
          await stage.current?.throw(dice);
        } catch {
          // no WebGL: nothing to show
        }
      });
    };
    window.addEventListener(PREVIEW_EVENT, show);
    return () => window.removeEventListener(PREVIEW_EVENT, show);
  }, []);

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
    const animate = diceAnimationOn() && can3d();
    for (const roll of fresh.slice(0, 3).reverse()) {
      const key = Math.random();
      const land = () => {
        setLive((l) => [{ roll, landed: true, key }, ...l].slice(0, 3));
        window.setTimeout(() => setLive((l) => l.filter((x) => x.key !== key)), SHOW_MS);
      };
      if (!animate) {
        land();
        continue;
      }
      queue.current = queue.current.then(async () => {
        try {
          if (!stage.current && canvas.current) {
            const { DiceStage } = await import('./dice3d/stage');
            if (canvas.current) stage.current = new DiceStage(canvas.current);
          }
          const { diceForRoll } = await import('./dice3d/stage');
          const dice = diceForRoll(roll.terms);
          if (stage.current && dice.length) await stage.current.throw(dice);
        } catch {
          // no WebGL after all: just show the result
        }
        land();
      });
    }
  }, [rolls]);

  return (
    <>
      <canvas ref={canvas} className="dice-stage" aria-hidden="true" />
      {live.length > 0 && (
        <div className="dice-overlay" aria-live="polite">
          {live.map(({ roll, key }) => (
            <div key={key} className="dice-toast">
              <RollCard
                roll={roll}
                viewerProfileId={viewerProfileId}
                onRoll={onRoll}
                onApply={onApply}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
