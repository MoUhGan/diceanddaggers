'use client';

import { ClassPortrait, type PortraitSize } from '../class-portraits/ClassPortrait';
import Image from 'next/image';

/**
 * Background portraits in the painted style of the class portraits (owner request
 * 2026-11-23). A background with the owner's own art (imported with
 * `node scripts/art/import-class-portraits.mjs --backgrounds "<folder>"`) shows it; until
 * then it borrows the class portrait closest to it (Acolyte → Cleric, …).
 */

/** Backgrounds whose own art is in /public/assets/background-portraits/<id>.webp. */
const OWN_ART = new Set<string>([]);

/** The class portrait that best fits each SRD background, used until it has its own art. */
const STAND_IN: Record<string, string> = {
  acolyte: 'cleric',
  criminal: 'rogue',
  sage: 'wizard',
  soldier: 'fighter',
};

export function BackgroundPortrait({
  backgroundId,
  size = 128,
  label,
}: {
  backgroundId: string;
  size?: PortraitSize;
  label?: string;
}) {
  if (OWN_ART.has(backgroundId)) {
    return (
      <Image
        src={`/assets/background-portraits/${backgroundId}.webp`}
        width={size}
        height={size}
        alt={label ?? ''}
        className={`class-portrait class-portrait-${size} round`}
        sizes={`${size}px`}
        loading="lazy"
      />
    );
  }
  return (
    <ClassPortrait
      className={STAND_IN[backgroundId] ?? null}
      size={size}
      {...(label ? { label } : {})}
    />
  );
}
