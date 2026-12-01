import type { MonsterDef } from './monsters';

/**
 * Attacks per Attack action (owner request 2026-11-18: action limits). SRD 5.2.1:
 *   Extra Attack — Barbarian, Fighter, Monk, Paladin, Ranger at level 5 (two attacks);
 *   Fighter Two Extra Attacks at 11 (three), Three Extra Attacks at 20 (four).
 *   Monsters — the Multiattack action ("makes two Tentacle attacks"; "one Claws attack and
 *   one Tail attack, or …": the first option counts).
 */
const EXTRA_ATTACK = new Set(['barbarian', 'fighter', 'monk', 'paladin', 'ranger']);

export function attacksPerAction(classId: string | null | undefined, level: number): number {
  if (!classId || !EXTRA_ATTACK.has(classId)) return 1;
  if (classId === 'fighter')
    return 1 + (level >= 5 ? 1 : 0) + (level >= 11 ? 1 : 0) + (level >= 20 ? 1 : 0);
  return level >= 5 ? 2 : 1;
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export function monsterAttacksPerAction(m: Pick<MonsterDef, 'actions'>): number {
  const line = m.actions.find((a) => a.startsWith('Multiattack.'));
  if (!line) return 1;
  // Only the first option, and not the "it can replace one attack" riders.
  const first = (line.split(/, or |\. It can |\. It /)[0] ?? line).toLowerCase();
  let n = 0;
  for (const match of first.matchAll(
    /\b(one|two|three|four|five|six)\b(?: [a-z'-]+){0,3}? attacks?\b/g,
  )) {
    n += WORDS[match[1] ?? ''] ?? 0;
  }
  return Math.max(1, n);
}

type OffhandWeapon = {
  name: string;
  offhandDamage?: string | undefined;
  count?: number | undefined;
};
/**
 * Why this Light weapon's extra attack is not allowed now (SRD 5.2.1 Light property), or
 * null: it must be Light, this turn's Attack action must already have used a Light weapon,
 * and it must be a different one (or a second of the same, e.g. two daggers). `log` is the
 * turn's spent economy (kind 'attack', note = the weapon's name).
 */
export function offhandRefusal(
  log: readonly { kind: string; note: string }[],
  attacks: readonly OffhandWeapon[],
  w: OffhandWeapon,
): string | null {
  if (!w.offhandDamage) return `${w.name} is not a Light weapon.`;
  const lightNames = new Set(attacks.filter((a) => a.offhandDamage).map((a) => a.name));
  const used = log.filter((x) => x.kind === 'attack' && lightNames.has(x.note)).map((x) => x.note);
  if (!used.length) return 'Attack with a Light weapon first (your Attack action).';
  const other = used.some((n) => n !== w.name) || (w.count ?? 1) >= 2;
  if (!other) return `The extra attack needs a different Light weapon than your ${w.name}.`;
  return null;
}

/**
 * Bonus-action class features that take effect on their own (owner request 2026-11-30),
 * with their SRD 5.2.1 uses. Cunning Action is Dash, Disengage or Hide as a Bonus Action.
 */
export const BONUS_FEATURES = [
  'second-wind',
  'rage',
  'cunning-dash',
  'cunning-disengage',
  'cunning-hide',
] as const;
export type BonusFeature = (typeof BONUS_FEATURES)[number];
/** The class feature (by name) each one needs. */
export const BONUS_FEATURE_SOURCE: Record<BonusFeature, string> = {
  'second-wind': 'Second Wind',
  rage: 'Rage',
  'cunning-dash': 'Cunning Action',
  'cunning-disengage': 'Cunning Action',
  'cunning-hide': 'Cunning Action',
};
/** Fighter: 2 uses, 3 at level 4, 4 at level 10. */
export const secondWindUses = (level: number): number => (level >= 10 ? 4 : level >= 4 ? 3 : 2);
/** Barbarian: 2 rages, 3 at 3, 4 at 6, 5 at 12, 6 at 17. */
export const rageUses = (level: number): number =>
  level >= 17 ? 6 : level >= 12 ? 5 : level >= 6 ? 4 : level >= 3 ? 3 : 2;
/** Rage Damage: +2, +3 at 9, +4 at 16. */
export const rageDamage = (level: number): number => (level >= 16 ? 4 : level >= 9 ? 3 : 2);
