'use client';

import { Icon } from '../ui/icon';
import type { InitiativeThrow, RollEntry } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import type { DieKind } from './dice3d/shapes';
import type { DiceStage, ThrownDie } from './dice3d/stage';
import { DieFace, RollCard, type ApplyRoll, type Roll } from './roll-card';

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

/**
 * Click to roll (owner request 2026-11-18): before a roll of yours is sent, the dice appear
 * in the middle of the screen and wait. Clicking them sends the roll (the server rolls it)
 * and they are thrown; Esc or Cancel backs out. Resolves true to roll, false to cancel.
 * With the dice animation off (or no 3D), it rolls straight away.
 */
type ArmRequest = {
  label: string;
  kinds: DieKind[];
  expression?: string | undefined;
  /** One colour per die (a bulk initiative roll). */
  colors?: readonly number[] | undefined;
  /** Wait for dice already being thrown to land first (a hit's damage after its d20). */
  afterThrows?: boolean | undefined;
  /** What a good roll is, in plain words. */
  goal?: string | undefined;
  done: (go: boolean) => void;
};
const ARM_EVENT = 'vtt:dice-arm';
let overlayMounted = false;
/** Whether a roll of yours will wait on screen for a click (else it rolls straight away). */
export function diceWaitOn(): boolean {
  return overlayMounted && diceAnimationOn() && can3d();
}
/** label: what the roll is for ("Stealth", "Longsword"); expression: the dice, when typed. */
export function armDice(
  label: string,
  kinds: DieKind[],
  expression?: string,
  colors?: readonly number[],
  afterThrows?: boolean,
  goal?: string,
): Promise<boolean> {
  if (!overlayMounted || !diceAnimationOn() || !can3d() || !kinds.length) {
    return Promise.resolve(true);
  }
  return new Promise((done) => {
    window.dispatchEvent(
      new CustomEvent<ArmRequest>(ARM_EVENT, {
        detail: { label, kinds, expression, colors, afterThrows, goal, done },
      }),
    );
  });
}
/**
 * What the waiting pop-up lists (owner request 2026-11-28): each kind of die with how many,
 * plus a flat bonus. From the expression when there is one, else from the dice shown.
 */
function diceSummary(req: ArmRequest): { dice: { sides: number; count: number }[]; bonus: number } {
  const counts = new Map<number, number>();
  let bonus = 0;
  if (req.expression) {
    for (const m of req.expression.matchAll(
      /([+-]?)([0-9]*)d([0-9]+)(?:k[hl][0-9]+)?|([+-])([0-9]+)(?![0-9]*d)/g,
    )) {
      if (m[3]) {
        const sides = Number(m[3]);
        counts.set(sides, (counts.get(sides) ?? 0) + (m[2] ? Number(m[2]) : 1));
      } else if (m[5]) bonus += (m[4] === '-' ? -1 : 1) * Number(m[5]);
    }
  } else {
    for (const k of req.kinds) {
      if (k === 'd10units') continue;
      const sides = k === 'd10tens' ? 100 : Number(k.slice(1));
      counts.set(sides, (counts.get(sides) ?? 0) + 1);
    }
  }
  const dice = [...counts].sort((a, b) => b[0] - a[0]).map(([sides, count]) => ({ sides, count }));
  return { dice, bonus };
}
/** Take away dice waiting for a click (their roll counts as cancelled). */
export function disarmDice(): void {
  window.dispatchEvent(new Event(DISARM_EVENT));
}
const DISARM_EVENT = 'vtt:dice-disarm';
/** The dice in an expression: "2d20kh1+5" → two d20s; "1d100" → tens + units. */
export function diceKinds(expression: string): DieKind[] {
  const out: DieKind[] = [];
  for (const m of expression.matchAll(/(\d*)d(\d+)/g)) {
    const n = Math.min(10, m[1] ? Number(m[1]) : 1);
    const sides = Number(m[2]);
    for (let i = 0; i < n; i++) {
      if (sides === 100) out.push('d10tens', 'd10units');
      else if ([4, 6, 8, 10, 12, 20].includes(sides)) out.push(`d${sides}` as DieKind);
    }
  }
  return out.slice(0, 8);
}

/**
 * The DM's bulk initiative roll (owner request 2026-11-30): every fighter gets its own d20
 * in its own colour, thrown together, with a key that says whose die is whose.
 */
export const FIGHTER_COLORS = [
  0xc62828, 0x1e88e5, 0x2e9d4f, 0xf2a20c, 0x8e44ad, 0x00a6a6, 0xe8608a, 0x6d4c41, 0x7cb342,
  0x3949ab, 0xff7043, 0x90a4ae,
] as const;
export const fighterColor = (i: number): number => FIGHTER_COLORS[i % FIGHTER_COLORS.length] ?? 0;
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const THROW_EVENT = 'vtt:initiative-throw';
/** Show the bulk initiative dice (from the server's results) on this screen. */
export function throwInitiative(t: InitiativeThrow): void {
  window.dispatchEvent(new CustomEvent<InitiativeThrow>(THROW_EVENT, { detail: t }));
}
const THROW_SHOW_MS = 7000;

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

/**
 * Whether this browser has WebGL, asked once. Every test makes a graphics context and a
 * browser keeps only about 16: testing on every roll pushed the map's own context out in the
 * middle of a fight (playtest 2026-12-20: white flash, then "The graphics context was lost").
 */
let webgl: boolean | null = null;
function hasWebgl(): boolean {
  if (webgl === null) {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      webgl = !!gl;
      gl?.getExtension('WEBGL_lose_context')?.loseContext(); // give it back at once
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

/** Real 3D dice need WebGL and someone who has not asked for less motion. */
function can3d(): boolean {
  try {
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches && hasWebgl();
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
  const [armed, setArmed] = useState<ArmRequest | null>(null);
  const [initKey, setInitKey] = useState<{ t: InitiativeThrow; key: number } | null>(null);
  /** Bumped each time dice are put out to wait; when the last throw began. */
  const armGen = useRef(0);
  const lastThrow = useRef(0);
  const getStage = async () => {
    if (!stage.current && canvas.current) {
      const { DiceStage } = await import('./dice3d/stage');
      if (canvas.current) stage.current = new DiceStage(canvas.current);
    }
    return stage.current;
  };

  // Click to roll: show the waiting dice; a click (or Esc) settles it.
  useEffect(() => {
    overlayMounted = true;
    const arm = (e: Event) => {
      const req = (e as CustomEvent<ArmRequest>).detail;
      const show = () => {
        armGen.current++;
        setArmed((prev) => {
          prev?.done(false); // a newer roll replaces one still waiting
          return req;
        });
        void getStage()
          .then((st) => st?.ready(req.kinds, req.colors))
          .catch(() => req.done(true));
      };
      if (!req.afterThrows) {
        show();
        return;
      }
      // After the throws queued so far, with a moment to read the landed dice.
      queue.current = queue.current.then(async () => {
        if (performance.now() - lastThrow.current < 6000) {
          await new Promise((r) => window.setTimeout(r, 900));
        }
        show();
      });
    };
    const disarm = () => {
      setArmed((prev) => {
        prev?.done(false);
        return null;
      });
      stage.current?.unready();
    };
    window.addEventListener(ARM_EVENT, arm);
    window.addEventListener(DISARM_EVENT, disarm);
    return () => {
      overlayMounted = false;
      window.removeEventListener(ARM_EVENT, arm);
      window.removeEventListener(DISARM_EVENT, disarm);
    };
  }, []);
  const settle = (go: boolean) => {
    if (!armed) return;
    armed.done(go);
    setArmed(null);
    if (!go) {
      stage.current?.unready();
      return;
    }
    // Clicked: the dice keep turning until the server's throw arrives. If none comes (the
    // roll failed, or made no dice), take them away rather than leave them spinning.
    const gen = armGen.current;
    const clickedAt = performance.now();
    window.setTimeout(() => {
      if (armGen.current === gen && lastThrow.current < clickedAt) stage.current?.unready();
    }, 4000);
  };
  useEffect(() => {
    if (!armed) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') settle(false);
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        settle(true);
      }
    };
    // Click the dice themselves (owner request 2026-12-02): the canvas lets clicks through, so
    // the page's pointer events are checked against the dice. A press on a die is kept from
    // the map underneath; anywhere else works as usual.
    const onDie = (e: PointerEvent | MouseEvent) =>
      !(e.target as Element | null)?.closest?.('.dice-armed-hint') &&
      !!stage.current?.waitingDieAt(e.clientX, e.clientY);
    const move = (e: PointerEvent) => {
      document.body.classList.toggle('dice-hover', onDie(e));
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !onDie(e)) return;
      e.preventDefault();
      e.stopPropagation();
      // The click that follows this press must not reach the map once the dice are gone.
      const once = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener('click', once, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', once, true), 600);
      settle(true);
    };
    const swallow = (e: MouseEvent) => {
      if (onDie(e)) e.stopPropagation();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('click', swallow, true);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('click', swallow, true);
      document.body.classList.remove('dice-hover');
    };
  });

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

  // Bulk initiative: all the d20s at once, each in its fighter's colour, then the key.
  useEffect(() => {
    const onThrow = (e: Event) => {
      const t = (e as CustomEvent<InitiativeThrow>).detail;
      if (!t.length) return;
      const key = Math.random();
      const land = () => {
        setInitKey({ t, key });
        window.setTimeout(() => setInitKey((k) => (k?.key === key ? null : k)), THROW_SHOW_MS);
      };
      if (!(diceAnimationOn() && can3d())) {
        land();
        return;
      }
      queue.current = queue.current.then(async () => {
        try {
          const st = await getStage();
          lastThrow.current = performance.now();
          await st?.throw(
            t.slice(0, 12).map((x, i) => ({
              kind: 'd20' as const,
              value: x.d20,
              color: fighterColor(i),
              highlight: x.d20 === 20 ? 'gold' : x.d20 === 1 ? 'red' : null,
            })),
          );
        } catch {
          // no WebGL after all: just show the key
        }
        land();
      });
    };
    window.addEventListener(THROW_EVENT, onThrow);
    return () => window.removeEventListener(THROW_EVENT, onThrow);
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
          if (stage.current && dice.length) {
            lastThrow.current = performance.now();
            await stage.current.throw(dice);
          }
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
      {armed && (
        <div className="dice-armed" role="dialog" aria-label={`Roll: ${armed.label}`}>
          {/* Mouse and touch click the 3D dice; this is for the keyboard and screen readers. */}
          <button type="button" className="sr-only" onClick={() => settle(true)}>
            Roll the dice: {armed.label}
          </button>
          <div className="dice-armed-hint">
            <strong>
              <Icon name="dice" /> Click a die to roll
            </strong>
            {(() => {
              const { dice, bonus } = diceSummary(armed);
              return (
                <span className="dice-armed-dice" aria-label="Dice">
                  {dice.map(({ sides, count }) => (
                    <span key={sides} className="dice-armed-chip">
                      <DieFace sides={sides} value={sides} />
                      {count}d{sides}
                    </span>
                  ))}
                  {bonus !== 0 && (
                    <span className="dice-armed-bonus">{bonus > 0 ? `+${bonus}` : bonus}</span>
                  )}
                </span>
              );
            })()}
            {armed.label && armed.label !== armed.expression && (
              <span className="dice-armed-for">
                for <strong>{armed.label}</strong>
              </span>
            )}
            {armed.goal && <span className="dice-armed-goal">{armed.goal}</span>}
            <button type="button" className="link-button small" onClick={() => settle(false)}>
              Cancel (Esc)
            </button>
          </div>
        </div>
      )}
      {initKey && (
        <div className="dice-overlay init-throw-wrap" aria-live="polite">
          <div className="dice-toast init-throw" data-testid="initiative-throw">
            <p className="init-throw-title">
              <strong>
                <Icon name="dice" /> Initiative
              </strong>
              <button
                type="button"
                className="link-button small"
                aria-label="Close"
                onClick={() => setInitKey(null)}
              >
                <Icon name="x" />
              </button>
            </p>
            <ol className="plain init-throw-list">
              {initKey.t.map((x, i) => (
                <li key={x.combatantId}>
                  <span
                    className="init-throw-swatch"
                    style={{ background: i < 12 ? hex(fighterColor(i)) : 'transparent' }}
                    aria-hidden="true"
                  />
                  <span className="init-throw-name">{x.name}</span>
                  <span className="init-throw-math muted small">
                    {x.d20}
                    {x.bonus ? (x.bonus > 0 ? ` + ${x.bonus}` : ` − ${-x.bonus}`) : ''}
                  </span>
                  <strong className="init-throw-total">{x.total}</strong>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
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
