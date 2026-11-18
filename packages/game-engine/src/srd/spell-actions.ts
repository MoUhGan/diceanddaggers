import type { SpellDef } from './spells';

/**
 * What a spell does when cast at a target (owner request 2026-11-18: the turn action menu),
 * read from its SRD 5.2.1 description:
 *   "Make a ranged spell attack" → an attack roll
 *   "must succeed on a Dexterity saving throw" → a save against your spell save DC
 *   "takes 1d10 Fire damage" / "deals 1d4 + 1 Force damage" → the damage dice
 *   "regains Hit Points equal to 2d8 plus your spellcasting ability modifier" → healing
 * Cantrips grow at character levels 5, 11 and 17 ("Cantrip Upgrade").
 */
export type SpellEffect = {
  attack: 'melee' | 'ranged' | null;
  save: string | null;
  damage: { dice: string; type: string } | null;
  heal: { dice: string; addModifier: boolean } | null;
};

const DAMAGE =
  /(\d+d\d+)(?:\s*\+\s*(\d+))? (Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder) damage/i;

/** Cantrip damage dice at this character level: 1d10 → 2d10 at 5, 3d10 at 11, 4d10 at 17. */
export function cantripDice(dice: string, characterLevel: number): string {
  const tiers =
    1 +
    (characterLevel >= 5 ? 1 : 0) +
    (characterLevel >= 11 ? 1 : 0) +
    (characterLevel >= 17 ? 1 : 0);
  return dice.replace(/^(\d+)d(\d+)/, (_, n: string, s: string) => `${Number(n) * tiers}d${s}`);
}

export function spellEffect(
  spell: Pick<SpellDef, 'description' | 'level'>,
  characterLevel = 1,
): SpellEffect {
  const text = spell.description.split('\n')[0] ?? spell.description;
  const atk = /(melee|ranged) spell attack/i.exec(text);
  const save = /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(
    text,
  );
  const dmg = DAMAGE.exec(text);
  const heal =
    /regains?(?: a number of)? Hit Points equal to (\d+d\d+)( plus your spellcasting ability modifier)?/i.exec(
      text,
    );
  let damage: SpellEffect['damage'] = null;
  if (dmg) {
    const base = `${dmg[1]}${dmg[2] ? `+${dmg[2]}` : ''}`;
    damage = {
      dice: spell.level === 0 ? cantripDice(base, characterLevel) : base,
      type: dmg[3] ?? '',
    };
  }
  return {
    attack: atk ? (atk[1]?.toLowerCase() as 'melee' | 'ranged') : null,
    save: save ? (save[1] ?? null) : null,
    damage,
    heal: heal ? { dice: heal[1] ?? '1d4', addModifier: !!heal[2] } : null,
  };
}
