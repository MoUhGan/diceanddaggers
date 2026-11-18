/**
 * Combat encounter difficulty (SRD 5.2.1, "XP Budget per Character"): multiply the
 * per-character budget by the party size and compare it with the monsters' total XP.
 */
export const XP_BUDGET: Record<number, [low: number, moderate: number, high: number]> = {
  1: [50, 75, 100],
  2: [100, 150, 200],
  3: [150, 225, 400],
  4: [250, 375, 500],
  5: [500, 750, 1100],
  6: [600, 1000, 1400],
  7: [750, 1300, 1700],
  8: [1000, 1700, 2100],
  9: [1300, 2000, 2600],
  10: [1600, 2300, 3100],
  11: [1900, 2900, 4100],
  12: [2200, 3700, 4700],
  13: [2600, 4200, 5400],
  14: [2900, 4900, 6200],
  15: [3300, 5400, 7800],
  16: [3800, 6100, 9800],
  17: [4500, 7200, 11700],
  18: [5000, 8700, 14200],
  19: [5500, 10700, 17200],
  20: [6400, 13200, 22000],
};

export type EncounterRating = 'Trivial' | 'Low' | 'Moderate' | 'High' | 'Beyond high';

export function encounterDifficulty(partyLevels: readonly number[], monsterXp: number) {
  const budget = { low: 0, moderate: 0, high: 0 };
  for (const lvl of partyLevels) {
    const row = XP_BUDGET[Math.min(20, Math.max(1, Math.round(lvl)))] ?? XP_BUDGET[1];
    if (!row) continue;
    budget.low += row[0];
    budget.moderate += row[1];
    budget.high += row[2];
  }
  const rating: EncounterRating =
    partyLevels.length === 0
      ? 'Trivial'
      : monsterXp > budget.high
        ? 'Beyond high'
        : monsterXp > budget.moderate
          ? 'High'
          : monsterXp > budget.low
            ? 'Moderate'
            : monsterXp > budget.low / 2
              ? 'Low'
              : 'Trivial';
  return { budget, xp: monsterXp, rating };
}
