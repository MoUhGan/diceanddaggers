import { checkBuild, deriveSheet, type CharacterBuild } from './builder';
import { classById, speciesById } from './data';
import { checkLevelChoices, type LevelEntry, type LevelProblem } from './leveling';

/**
 * Check a builder character read from a file (owner request 2026-11-24): the level 1 build
 * must pass the builder's rules and every recorded level-up must be one the level-up wizard
 * could have made — the right next level, valid choices, and HP within what the hit die allows.
 */
export function checkCharacterHistory(
  build: CharacterBuild,
  history: LevelEntry[],
): LevelProblem[] {
  const first = checkBuild(build);
  if (first.length > 0)
    return first.map((p) => ({ field: `build.${p.field}`, message: p.message }));
  const cls = classById(build.classId);
  const species = speciesById(build.speciesId);
  if (!cls) return [{ field: 'build.classId', message: 'Unknown class.' }];
  for (let i = 0; i < history.length; i++) {
    const entry = history[i] as LevelEntry;
    const at = `levels.${i}`;
    if (entry.level !== i + 2) {
      return [{ field: at, message: 'The level-ups are not in order (2, 3, 4, …).' }];
    }
    const prefix = history.slice(0, i);
    const before = deriveSheet(build, prefix);
    const { subclass, asi, cantrips, spells, spellbook, arcanum } = entry;
    const choices = Object.fromEntries(
      Object.entries({ subclass, asi, cantrips, spells, spellbook, arcanum }).filter(
        ([, v]) => v !== undefined,
      ),
    );
    const problems = checkLevelChoices(
      build,
      prefix,
      entry.level,
      choices,
      {
        cantrips: before.spells.cantrips.map((x) => x.id),
        spellbook: before.spells.spellbook.map((x) => x.id),
      },
      before.scores,
    );
    if (problems.length > 0) {
      return problems.map((p) => ({
        field: `${at}.${p.field}`,
        message: `Level ${entry.level}: ${p.message}`,
      }));
    }
    const conMod = Math.floor(((before.scores.con ?? 10) - 10) / 2);
    const bonus = species?.hpPerLevel ?? 0;
    const lo = Math.max(1, 1 + conMod) + bonus;
    const hi = Math.max(1, cls.hitDie + conMod) + bonus;
    if (!Number.isInteger(entry.hpGain) || entry.hpGain < lo || entry.hpGain > hi) {
      return [
        {
          field: `${at}.hpGain`,
          message: `Level ${entry.level}: an HP gain of ${entry.hpGain} is not possible (${lo}–${hi}).`,
        },
      ];
    }
  }
  return [];
}
