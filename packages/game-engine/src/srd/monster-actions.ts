import type { MonsterDef } from './monsters';
import { findMonster } from './monster-lookup';

/**
 * Rollable parts of an SRD 5.2.1 stat block (owner request 2026-11-18: one-click monster
 * rolls in the combat tracker). Parses the action text the SRD uses:
 *   "Scimitar. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage."
 *   "Fire Breath. Dexterity Saving Throw: DC 13, … Failure: 24 (7d6) Fire damage. …"
 * into an attack bonus, damage dice expressions (for the dice roller) and save DCs.
 */

export type MonsterDamage = { dice: string; type: string };
export type MonsterAction = {
  name: string;
  /** Attack roll bonus (+4), or null for save/other actions. */
  toHit: number | null;
  kind: 'melee' | 'ranged' | 'melee or ranged' | null;
  damage: MonsterDamage[];
  save: { ability: string; dc: number } | null;
  /** The full text, for the DM to read. */
  text: string;
  section: 'action' | 'bonus' | 'reaction' | 'legendary';
};

const ATTACK = /^(.+?)\.\s+(Melee or Ranged|Melee|Ranged) Attack Roll:\s*([+-]\d+)/;
const SAVE =
  /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw:\s*DC (\d+)/;
// "12 (2d6 + 5) Bludgeoning damage" / "plus 3 (1d6) Acid damage"
const DICE_DAMAGE = /\d+ \(([\dd+\-−\s]+)\) ([A-Z][a-z]+) damage/g;
// "Hit: 1 Piercing damage" (flat)
const FLAT_DAMAGE = /Hit: (\d+) ([A-Z][a-z]+) damage/;

/** Turn "2d6 + 5" into a roller expression "2d6+5". */
const toExpr = (s: string) => s.replace(/−/g, '-').replace(/\s+/g, '');

export function parseMonsterAction(line: string, section: MonsterAction['section']): MonsterAction {
  const atk = ATTACK.exec(line);
  const dot = line.indexOf('. ');
  const name = atk?.[1] ?? (dot > 0 && dot < 70 ? line.slice(0, dot) : line.slice(0, 40));
  const damage: MonsterDamage[] = [];
  for (const m of line.matchAll(DICE_DAMAGE)) {
    damage.push({ dice: toExpr(m[1] ?? ''), type: m[2] ?? '' });
  }
  if (damage.length === 0) {
    const flat = FLAT_DAMAGE.exec(line);
    if (flat) damage.push({ dice: flat[1] ?? '1', type: flat[2] ?? '' });
  }
  const save = SAVE.exec(line);
  return {
    name: name.trim(),
    toHit: atk ? Number(atk[3]) : null,
    kind: atk ? (atk[2]?.toLowerCase() as MonsterAction['kind']) : null,
    damage,
    save: save ? { ability: save[1] ?? '', dc: Number(save[2]) } : null,
    text: line,
    section,
  };
}

/** Every action of a monster, attacks and saves first. */
export function monsterActions(m: MonsterDef): MonsterAction[] {
  const all = [
    ...m.actions.map((l) => parseMonsterAction(l, 'action')),
    ...m.bonusActions.map((l) => parseMonsterAction(l, 'bonus')),
    ...m.reactions.map((l) => parseMonsterAction(l, 'reaction')),
    ...m.legendaryActions.map((l) => parseMonsterAction(l, 'legendary')),
  ];
  const rollable = (a: MonsterAction) => a.toHit !== null || a.damage.length > 0 || !!a.save;
  return [...all.filter(rollable), ...all.filter((a) => !rollable(a))];
}

/** The SRD creature behind a combatant name like "Goblin 3" or "Goblin". */
export function monsterForCombatant(name: string): MonsterDef | null {
  return findMonster(name.replace(/\s+\d+$/, '')) ?? findMonster(name);
}
