'use client';

/* eslint-disable @next/next/no-img-element -- small static icons; next/image adds nothing here */
import { useState } from 'react';

/**
 * Class portrait icon (original art in /public/assets/classes, made by
 * scripts/art/class-icons.mjs). Accepts a class id or a class name ("Fighter"); our
 * Tinkerer uses the artificer portrait. Unknown or homebrew classes show the placeholder.
 */
const KNOWN = new Set([
  'barbarian',
  'bard',
  'cleric',
  'druid',
  'fighter',
  'monk',
  'paladin',
  'ranger',
  'rogue',
  'sorcerer',
  'warlock',
  'wizard',
  'artificer',
]);
const ALIASES: Record<string, string> = { tinkerer: 'artificer' };

export function classIconFile(classIdOrName: string | null | undefined): string {
  const key = (classIdOrName ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
  const id = ALIASES[key] ?? key;
  return `/assets/classes/${KNOWN.has(id) ? id : 'placeholder'}.webp`;
}

export function ClassIcon({
  classId,
  size = 64,
  label,
}: {
  /** Class id or name. */
  classId: string | null | undefined;
  size?: 32 | 64 | 128;
  /** Accessible name; omit when the class name is already shown next to it. */
  label?: string;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <img
      className={`class-icon class-icon-${size}`}
      src={broken ? '/assets/classes/placeholder.webp' : classIconFile(classId)}
      width={size}
      height={size}
      alt={label ?? ''}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}
