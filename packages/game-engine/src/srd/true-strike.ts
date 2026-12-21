import type { DerivedSheet } from './builder';
import { WEAPONS } from './data';

/**
 * True Strike (SRD 5.2.1) is an attack with a weapon you hold, using your spellcasting ability
 * to hit and for damage, with extra Radiant damage at levels 5, 11 and 17 (playtest 2026-12-20:
 * it used to do nothing). Null when the character cannot make that attack.
 */
export function trueStrike(
  d: Pick<DerivedSheet, 'attacks' | 'spellcasting' | 'level' | 'proficiencyBonus'>,
  weapon: string,
): { toHit: number; damage: { dice: string; type: string }[] } | null {
  const w = d.attacks.some((a) => a.name === weapon) && WEAPONS.find((x) => x.name === weapon);
  if (!w || !d.spellcasting) return null;
  const mod = d.spellcasting.attackBonus - d.proficiencyBonus;
  const extra = d.level >= 17 ? 3 : d.level >= 11 ? 2 : d.level >= 5 ? 1 : 0;
  return {
    toHit: d.spellcasting.attackBonus,
    damage: [
      { dice: `${w.damage}${mod ? (mod > 0 ? `+${mod}` : `${mod}`) : ''}`, type: w.damageType },
      ...(extra ? [{ dice: `${extra}d6`, type: 'Radiant' }] : []),
    ],
  };
}
