import type { Targeting } from '@vtt/game-engine';

/**
 * Aiming an attack or spell on the map (owner request 2026-11-18). Whoever picks the action
 * says what it is and whose token it comes from; the table draws its range and area.
 */
export type AimRequest = {
  label: string;
  /** The token it comes from (monsters: the combatant's token). */
  tokenId?: string | null | undefined;
  /** Or the character it comes from (its token on the scene). */
  actorId?: string | null | undefined;
  targeting: Targeting;
};
export type OnAim = (a: AimRequest) => void;
