import Image from 'next/image';

/**
 * The Dice & Daggers emblem (owner art, 2026-11-23; /public/assets/logo). Used sparingly:
 * the header, the home screen and the sign-in / sign-up pages.
 */
export function GameLogo({
  variant,
  priority = false,
  fullSize = false,
}: {
  /** header: small, in the top bar; hero: the home screen title; page: above a form. */
  variant: 'header' | 'hero' | 'page';
  priority?: boolean;
  /**
   * Serve the original 1200px art untouched (no resized, re-compressed copy): the front
   * page zooms the logo in from very close, which shows every missing pixel.
   */
  fullSize?: boolean;
}) {
  const small = variant === 'header';
  return (
    <Image
      src={small ? '/assets/logo/logo-small.webp' : '/assets/logo/logo.webp'}
      width={small ? 320 : 1200}
      height={small ? 120 : 449}
      alt="Dice & Daggers"
      className={`game-logo game-logo-${variant}`}
      sizes={small ? '120px' : variant === 'hero' ? '(max-width: 40rem) 90vw, 520px' : '320px'}
      priority={priority || variant !== 'page'}
      unoptimized={fullSize && !small}
    />
  );
}
