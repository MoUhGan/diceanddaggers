/**
 * Dice (REALTIME_PROTOCOL.md §8.3) — MVP-1. Pure: parsing and evaluation take an injected
 * random source, so the server supplies crypto randomness and tests supply fixed faces.
 *
 * Grammar (case-insensitive, spaces ignored), bounded so a request can never be expensive:
 *   expr  := term (('+' | '-') term)*
 *   term  := dice | integer
 *   dice  := [count] 'd' sides [('kh' | 'kl') keep]
 * sides ∈ {4, 6, 8, 10, 12, 20, 100}; count 1–50; total dice ≤ 100; constants 0–1000;
 * at most 10 terms; expression ≤ 100 characters. Advantage is `2d20kh1`, disadvantage `2d20kl1`.
 */

export const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100] as const;
export const DICE_EXPRESSION_MAX = 100;
const MAX_TERMS = 10;
const MAX_COUNT = 50;
const MAX_DICE = 100;
const MAX_CONSTANT = 1000;

export type DiceTerm =
  | {
      kind: 'dice';
      sign: 1 | -1;
      count: number;
      sides: number;
      keep?: { mode: 'kh' | 'kl'; n: number };
    }
  | { kind: 'constant'; sign: 1 | -1; value: number };

export type RolledTerm =
  | {
      kind: 'dice';
      sign: 1 | -1;
      count: number;
      sides: number;
      keep?: { mode: 'kh' | 'kl'; n: number };
      faces: number[];
      /** Indexes into `faces` that count (all of them unless keep is used). */
      kept: number[];
      subtotal: number;
    }
  | { kind: 'constant'; sign: 1 | -1; value: number };

export type RollResult = {
  /** Normalized expression, e.g. `2d20kh1+5`. */
  expression: string;
  terms: RolledTerm[];
  modifierTotal: number;
  total: number;
};

export class DiceError extends Error {}

const TERM_RE = /^(\d*)d(\d+)(?:(kh|kl)(\d+))?$|^(\d+)$/;

export function parseDice(input: string): DiceTerm[] {
  if (typeof input !== 'string' || input.length > DICE_EXPRESSION_MAX) {
    throw new DiceError(`Use at most ${DICE_EXPRESSION_MAX} characters.`);
  }
  const s = input.toLowerCase().replace(/\s+/g, '');
  if (s === '') throw new DiceError('Enter dice to roll, for example 1d20+3.');
  const parts = s.match(/[+-]?[^+-]+/g);
  if (!parts || parts.join('') !== s) throw new DiceError('That is not a dice expression.');
  if (parts.length > MAX_TERMS) throw new DiceError(`Use at most ${MAX_TERMS} terms.`);
  let dice = 0;
  return parts.map((raw, i) => {
    const sign: 1 | -1 = raw.startsWith('-') ? -1 : 1;
    const body = raw.replace(/^[+-]/, '');
    if (i > 0 && !/^[+-]/.test(raw)) throw new DiceError('That is not a dice expression.');
    const m = TERM_RE.exec(body);
    if (!m) throw new DiceError(`"${body}" is not a die or a number.`);
    if (m[5] !== undefined) {
      const value = Number(m[5]);
      if (value > MAX_CONSTANT) throw new DiceError(`Numbers can be at most ${MAX_CONSTANT}.`);
      return { kind: 'constant', sign, value };
    }
    const count = m[1] === '' ? 1 : Number(m[1]);
    const sides = Number(m[2]);
    if (!(DICE_SIDES as readonly number[]).includes(sides)) {
      throw new DiceError(`d${sides} is not supported; use d4, d6, d8, d10, d12, d20 or d100.`);
    }
    if (count < 1 || count > MAX_COUNT)
      throw new DiceError(`Roll 1 to ${MAX_COUNT} dice at a time.`);
    dice += count;
    if (dice > MAX_DICE) throw new DiceError(`Roll at most ${MAX_DICE} dice in total.`);
    const term: DiceTerm = { kind: 'dice', sign, count, sides };
    if (m[3]) {
      const n = Number(m[4]);
      if (n < 1 || n > count) throw new DiceError(`Keep between 1 and ${count} dice.`);
      term.keep = { mode: m[3] as 'kh' | 'kl', n };
    }
    return term;
  });
}

const fmt = (t: DiceTerm, first: boolean) => {
  const sign = t.sign < 0 ? '-' : first ? '' : '+';
  if (t.kind === 'constant') return `${sign}${t.value}`;
  return `${sign}${t.count}d${t.sides}${t.keep ? `${t.keep.mode}${t.keep.n}` : ''}`;
};

/** `random(sides)` must return an integer in [1, sides]. */
export function rollDice(input: string, random: (sides: number) => number): RollResult {
  const terms = parseDice(input);
  let modifierTotal = 0;
  let total = 0;
  const rolled = terms.map((t): RolledTerm => {
    if (t.kind === 'constant') {
      modifierTotal += t.sign * t.value;
      total += t.sign * t.value;
      return t;
    }
    const faces = Array.from({ length: t.count }, () => {
      const f = random(t.sides);
      if (!Number.isInteger(f) || f < 1 || f > t.sides) throw new Error('bad random source');
      return f;
    });
    let kept = faces.map((_, i) => i);
    if (t.keep) {
      const face = (i: number) => faces[i] ?? 0;
      const order = [...kept].sort((a, b) =>
        t.keep?.mode === 'kh' ? face(b) - face(a) || a - b : face(a) - face(b) || a - b,
      );
      kept = order.slice(0, t.keep.n).sort((a, b) => a - b);
    }
    const subtotal = kept.reduce((sum, i) => sum + (faces[i] ?? 0), 0);
    total += t.sign * subtotal;
    return { ...t, faces, kept, subtotal };
  });
  return {
    expression: terms.map((t, i) => fmt(t, i === 0)).join(''),
    terms: rolled,
    modifierTotal,
    total,
  };
}
