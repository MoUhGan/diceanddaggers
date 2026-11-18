'use client';

import type { ReactNode } from 'react';

/**
 * A battle-log sentence for the chat (owner request 2026-11-18): every creature's name in its
 * colour (players' token colours, the DM's creatures red) and the numbers (rolls, damage,
 * healing) in the colour of the creature acting, the first one named.
 */
export type NameColors = ReadonlyMap<string, string>;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function LogText({ text, colors }: { text: string; colors: NameColors }): ReactNode {
  const names = [...colors.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `${names.length ? `(${names.map(escape).join('|')})|` : '()'}(\\d+(?:/\\d+)?)`,
    'g',
  );
  const out: ReactNode[] = [];
  let actor: string | undefined;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (m[1]) {
      const color = colors.get(m[1]);
      actor ??= color;
      out.push(
        <strong key={k++} style={{ color }}>
          {m[1]}
        </strong>,
      );
    } else {
      out.push(
        <strong key={k++} className="log-num" style={actor ? { color: actor } : undefined}>
          {m[2]}
        </strong>,
      );
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
