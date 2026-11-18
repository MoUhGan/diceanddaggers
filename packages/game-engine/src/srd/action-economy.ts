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
