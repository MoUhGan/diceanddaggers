import { checkBuild, deriveSheet, type CharacterBuild } from './builder';
import { levelNeeds, type LevelEntry } from './leveling';
import { onSpellList } from './original';
import { SPELLS } from './spells';

/**
 * Change spells on a builder character after it was made (owner request 2026-11-23): the
 * level 1 builder locks once a character levels up, so the sheet edits spells here.
 *
 *  - prepared: the whole current prepared list (the rules let casters change it after a
 *    Long Rest), same count and spell levels as the level they are at.
 *  - cantrips: every class cantrip, re-picked; only while the caller allows it (drafts).
 *    They are spread back over the builder and the level-ups that taught them, so the
 *    counts per level stay as they were.
 */
export type SpellEdit = { cantrips: string[]; prepared: string[] };
export type SpellEditProblem = { field: 'cantrips' | 'prepared'; message: string };

const spell = (id: string) => SPELLS.find((s) => s.id === id);
const distinct = (ids: string[]) => new Set(ids).size === ids.length;
const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

export function applySpellEdit(
  build: CharacterBuild,
  history: LevelEntry[],
  edit: SpellEdit,
  opts: { cantrips: boolean },
): { build: CharacterBuild; history: LevelEntry[]; problems: SpellEditProblem[] } {
  const problems: SpellEditProblem[] = [];
  const before = deriveSheet(build, history);
  const list = build.classId;
  const oldCantrips = before.spells.cantrips.map((s) => s.id);

  // Cantrips.
  if (!opts.cantrips) {
    if (!sameSet(edit.cantrips, oldCantrips)) {
      problems.push({
        field: 'cantrips',
        message: 'Cantrips can only be changed while the character is a draft.',
      });
    }
  } else {
    const mi = build.magicInitiate?.cantrips ?? [];
    if (
      edit.cantrips.length !== oldCantrips.length ||
      !distinct(edit.cantrips) ||
      edit.cantrips.some((id) => {
        const s = spell(id);
        return !s || s.level !== 0 || !onSpellList(s, list) || mi.includes(id);
      })
    ) {
      problems.push({
        field: 'cantrips',
        message: `Choose ${oldCantrips.length} different cantrips from your class list (not your Magic Initiate ones).`,
      });
    }
  }

  // Prepared spells: count and highest spell level for the level the character is at.
  const level = 1 + history.length;
  const nextBuild: CharacterBuild = { ...build };
  const nextHistory = history.map((h) => ({ ...h }));
  if (level > 1) {
    const need = levelNeeds(build, history.slice(0, -1), level);
    const book = before.spells.spellbook.map((s) => s.id);
    if (
      edit.prepared.length !== need.prepared ||
      !distinct(edit.prepared) ||
      edit.prepared.some((id) => {
        const s = spell(id);
        if (!s || s.level < 1 || s.level > need.maxSpellLevel || !onSpellList(s, list)) return true;
        return list === 'wizard' && !book.includes(id);
      })
    ) {
      problems.push({
        field: 'prepared',
        message: `Prepare ${need.prepared} spells of level 1–${need.maxSpellLevel}${list === 'wizard' ? ' from your spellbook' : ''}.`,
      });
    }
  }

  // Spread the cantrips back where they were learned, and set the prepared list.
  let i = 0;
  const take = (n: number) => edit.cantrips.slice(i, (i += n));
  if (build.cantrips) nextBuild.cantrips = take(build.cantrips.length);
  for (const h of nextHistory) if (h.cantrips) h.cantrips = take(h.cantrips.length);
  const last = [...nextHistory].reverse().find((h) => h.spells);
  if (last) last.spells = [...edit.prepared];
  else nextBuild.spells = [...edit.prepared];

  // Level 1: the builder's own check covers the counts and lists.
  if (level === 1) {
    for (const p of checkBuild(nextBuild)) {
      if (p.field === 'cantrips' || p.field === 'spells') {
        problems.push({
          field: p.field === 'spells' ? 'prepared' : 'cantrips',
          message: p.message,
        });
      }
    }
  }
  return { build: nextBuild, history: nextHistory, problems };
}
