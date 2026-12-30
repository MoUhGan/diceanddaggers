'use client';

import { DieFace } from './roll-card';

/**
 * The dice a button will have you roll, as little dice (owner request 2026-12-30: picking an
 * attack should feel like picking up dice). "1d20+5" becomes a red d20 and "+5".
 */
export type DiceRoll = {
  /** The dice, e.g. "1d20+5" or "2d6+3". */
  dice: string;
  /** What they are for: "to hit", "Slashing", "healing". */
  label: string;
};

/** "2d6+3+1d8" → 2 d6s and a d8, plus 3. Flat damage ("1") has no dice. */
export function splitDice(expression: string): {
  dice: { sides: number; count: number }[];
  bonus: number;
} {
  const dice: { sides: number; count: number }[] = [];
  let bonus = 0;
  for (const m of expression
    .replace(/\s+/g, '')
    .matchAll(/([+-]?)(\d*)d(\d+)(?:k[hl]\d+)?|([+-]?)(\d+)/g)) {
    if (m[3]) dice.push({ sides: Number(m[3]), count: m[2] ? Number(m[2]) : 1 });
    else bonus += (m[4] === '-' ? -1 : 1) * Number(m[5]);
  }
  return { dice, bonus };
}

export function DiceLine({ rolls }: { rolls: readonly DiceRoll[] }) {
  return (
    <span className="dice-line">
      {rolls.map((r, i) => {
        const { dice, bonus } = splitDice(r.dice);
        return (
          <span key={i} className="dice-line-roll">
            {dice.map((d, j) => (
              <span key={j} className="dice-line-die">
                <span aria-hidden="true">
                  <DieFace sides={d.sides} value="" />
                </span>
                {d.count > 1 ? d.count : ''}d{d.sides}
              </span>
            ))}
            {bonus !== 0 && <span>{dice.length && bonus > 0 ? `+${bonus}` : bonus}</span>}
            <span className="dice-line-for">{r.label}</span>
          </span>
        );
      })}
    </span>
  );
}
