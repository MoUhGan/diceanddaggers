'use client';

import Image from 'next/image';
import { CharacterArt } from '../character-art';

/**
 * Background pictures (owner request 2026-11-23): the owner's still-life paintings in
 * /public/assets/background/<id>.webp (scripts/art/import-art.mjs background <folder>).
 * A background without one (e.g. homebrew) keeps the drawn figure.
 */
export const BACKGROUND_ART = new Set(['acolyte', 'criminal', 'sage', 'soldier']);

export function BackgroundArt({
  backgroundId,
  name,
  speciesId,
  size = 128,
}: {
  backgroundId: string;
  name: string;
  /** For the drawn fallback. */
  speciesId?: string | undefined;
  size?: 64 | 128 | 256;
}) {
  if (!BACKGROUND_ART.has(backgroundId)) {
    return <CharacterArt outfitId={backgroundId} speciesId={speciesId} name={name} />;
  }
  return (
    <Image
      src={`/assets/background/${backgroundId}.webp`}
      width={size}
      height={size}
      alt=""
      className={`background-art background-art-${size}`}
      sizes={`${size}px`}
      loading="lazy"
    />
  );
}
