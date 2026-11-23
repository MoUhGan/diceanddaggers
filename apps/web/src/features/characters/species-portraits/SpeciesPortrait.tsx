'use client';

import Image from 'next/image';
import { CharacterArt } from '../character-art';

/**
 * Species portraits (owner request 2026-11-23): the owner's paintings in
 * /public/assets/species/<id>.webp (imported with scripts/art/import-species-portraits.mjs).
 * A species without a painting (e.g. homebrew) keeps the drawn figure.
 */
export const SPECIES_ART = new Set([
  'dragonborn',
  'dwarf',
  'elf',
  'gnome',
  'goliath',
  'halfling',
  'human',
  'orc',
  'tiefling',
  'forged',
]);

export function SpeciesPortrait({
  speciesId,
  name,
  size = 128,
  outfitId,
}: {
  speciesId: string;
  /** Shown as the drawn figure's label when there is no painting. */
  name: string;
  size?: 64 | 128 | 256;
  /** For the drawn fallback: dress it in the chosen class's outfit. */
  outfitId?: string | undefined;
}) {
  if (!SPECIES_ART.has(speciesId)) {
    return <CharacterArt speciesId={speciesId} bareHead outfitId={outfitId} name={name} />;
  }
  return (
    <Image
      src={`/assets/species/${speciesId}.webp`}
      width={size}
      height={size}
      alt=""
      className={`class-portrait class-portrait-${size} round`}
      sizes={`${size}px`}
      loading="lazy"
    />
  );
}
