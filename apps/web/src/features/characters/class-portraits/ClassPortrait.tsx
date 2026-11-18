'use client';

import Image from 'next/image';
import { useState } from 'react';
import { CLASS_PORTRAITS, portraitClass, portraitSources } from './classPortraitMap';

export type PortraitSize = 32 | 64 | 128 | 256;

/**
 * A class portrait: give it a class id or name, it shows the matching image (see
 * classPortraitMap.ts), falling back step by step if an image is missing.
 *
 * Loading: next/image serves each portrait resized to the size shown (2× for sharp
 * screens) as WebP/AVIF and caches it, so a large PNG costs a few KB at 32–128 px; small
 * sizes load lazily; `priority` is for the one big portrait above the fold.
 */
export function ClassPortrait({
  className: classIdOrName,
  size = 64,
  round = true,
  label,
  priority = false,
}: {
  /** Class id ("wizard") or display name ("Wizard"). Unknown → default portrait. */
  className: string | null | undefined;
  size?: PortraitSize;
  /** Circular crop (default) or rounded square. */
  round?: boolean;
  /** Accessible text; omit when the class name is shown next to it (decorative). */
  label?: string;
  priority?: boolean;
}) {
  const sources = portraitSources(classIdOrName);
  // Index into `sources`; reset when the class changes.
  const [state, setState] = useState({ key: classIdOrName, i: 0 });
  const i = state.key === classIdOrName ? state.i : 0;
  const src = sources[Math.min(i, sources.length - 1)] ?? sources[0] ?? '';
  const id = portraitClass(classIdOrName);
  return (
    <Image
      key={src}
      src={src}
      width={size}
      height={size}
      alt={label ?? ''}
      title={label ?? (id ? CLASS_PORTRAITS[id] : undefined)}
      className={`class-portrait class-portrait-${size}${round ? ' round' : ''}`}
      sizes={`${size}px`}
      priority={priority}
      loading={priority ? undefined : 'lazy'}
      onError={() => {
        if (i < sources.length - 1) setState({ key: classIdOrName, i: i + 1 });
      }}
    />
  );
}
