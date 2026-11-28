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
  return findMonster(name.replace(/\s+(\d+|[A-Z])$/, '')) ?? findMonster(name);
}

/**
 * A creature's walking speed in feet from its SRD speed line ("30 ft., Fly 60 ft." → 30);
 * null when it has no walking speed listed first (e.g. only a swim speed).
 */
export function walkSpeedFt(speed: string | undefined | null): number | null {
  const m = /^\s*(\d+)\s*ft/i.exec(speed ?? '');
  return m ? Number(m[1]) : null;
}

/**
 * How far a DM's creature may move on its turn (owner request 2026-11-28: every creature has a
 * limit). Its walking speed; a creature that only flies, swims or climbs uses its fastest
 * speed; one with no stat block moves 30 ft, like a character with no speed set.
 */
export function creatureSpeedFt(m: MonsterDef | null | undefined): number {
  if (!m) return 30;
  const walk = walkSpeedFt(m.speed);
  if (walk) return walk;
  const all = [...(m.speed ?? '').matchAll(/(d+)s*ft/gi)].map((x) => Number(x[1]));
  return all.length && Math.max(...all) > 0 ? Math.max(...all) : 30;
}

/** A critical hit rolls the damage dice twice: "2d6+3" → "4d6+3" (modifiers are not doubled). */
export function critDamage(expression: string): string {
  return expression.replace(/(\d*)d(\d+)/g, (_, n: string, sides: string) => {
    const count = n === '' ? 1 : Number(n);
    return `${count * 2}d${sides}`;
  });
}

/** Damage after a creature's immunity, resistance or vulnerability to that damage type. */
export function adjustDamage(
  amount: number,
  type: string,
  m: Pick<MonsterDef, 'resistances' | 'immunities' | 'vulnerabilities'> | null | undefined,
): { amount: number; note: string | null } {
  if (!m || !type) return { amount, note: null };
  if (m.immunities.includes(type)) return { amount: 0, note: `immune to ${type}` };
  if (m.resistances.includes(type)) {
    return { amount: Math.floor(amount / 2), note: `resists ${type} (half)` };
  }
  if (m.vulnerabilities.includes(type)) {
    return { amount: amount * 2, note: `vulnerable to ${type} (double)` };
  }
  return { amount, note: null };
}

/** Concentration check DC after taking this much damage (SRD 5.2.1: 10 or half, max 30). */
export const concentrationDc = (damage: number) =>
  Math.min(30, Math.max(10, Math.floor(damage / 2)));

export const DAMAGE_TYPES = [
  'Acid',
  'Bludgeoning',
  'Cold',
  'Fire',
  'Force',
  'Lightning',
  'Necrotic',
  'Piercing',
  'Poison',
  'Psychic',
  'Radiant',
  'Slashing',
  'Thunder',
] as const;
