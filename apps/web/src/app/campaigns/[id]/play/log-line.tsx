'use client';

import type { ReactNode } from 'react';

/**
 * A battle-log sentence for the chat (owner requests 2026-11-18, 2026-12-02): every creature's
 * name in its own colour (players' token colours, the DM's creatures violet), damage ("7
 * piercing damage") in red and healing ("regains 5 HP") in green, so they stand out from every
 * other word. Everything else (rolls, AC, the reason damage was halved) is plain text.
 */
export type NameColors = ReadonlyMap<string, string>;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "7 damage", "7 piercing damage". */
const DAMAGE = String.raw`\d+(?: [a-z]+)? damage`;
/** "regains 5 HP". */
const HEALING = String.raw`regains \d+ HP`;
/** "(rolled 7, halved: Specter resists piercing)": why the damage differs from the dice. */
const RESIST = String.raw`\(rolled \d+, [^)]*\)`;

export function LogText({ text, colors }: { text: string; colors: NameColors }): ReactNode {
  const names = [...colors.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `${names.length ? `(${names.map(escape).join('|')})` : '(?!)'}|(${DAMAGE})|(${HEALING})|(${RESIST})|(\\d+(?:/\\d+)?)`,
    'g',
  );
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (m[1]) {
      out.push(
        <strong key={k++} className="log-name" style={{ color: colors.get(m[1]) }}>
          {m[1]}
        </strong>,
      );
    } else if (m[2]) {
      out.push(
        <strong key={k++} className="log-damage">
          {m[2]}
        </strong>,
      );
    } else if (m[3]) {
      out.push(
        <strong key={k++} className="log-heal">
          {m[3]}
        </strong>,
      );
    } else if (m[4]) {
      out.push(
        <span key={k++} className="log-resist">
          {m[4]}
        </span>,
      );
    } else {
      out.push(
        <span key={k++} className="log-num">
          {m[5]}
        </span>,
      );
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
