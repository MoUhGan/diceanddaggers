import { describe, expect, it } from 'vitest';
import { applyAsis, checkLevelChoices, levelNeeds, proficiencyBonusAt } from './leveling';

const wiz = { classId: 'wizard' };
const known = { cantrips: [], spellbook: [] };
const scores = { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 };

describe('leveling 1-5', () => {
  it('knows what each level asks for', () => {
    expect(levelNeeds({ classId: 'fighter' }, [], 3).subclassOptions.map((s) => s.id)).toEqual([
      'champion',
    ]);
    expect(levelNeeds({ classId: 'fighter' }, [], 4).asi).toBe(true);
    expect(levelNeeds(wiz, [], 3)).toMatchObject({
      maxSpellLevel: 2,
      prepared: 6,
      spellbookAdd: 2,
    });
    expect(levelNeeds(wiz, [], 4).newCantrips).toBe(1);
    expect(levelNeeds({ classId: 'paladin' }, [], 5).maxSpellLevel).toBe(2);
    expect(proficiencyBonusAt(5)).toBe(3);
  });

  it('checks ASI caps and spell levels', () => {
    const asi = (a: 'int' | 'str') => ({ asi: { mode: 'plus-two' as const, ability: a } });
    const hi = { ...scores, int: 19 };
    expect(
      checkLevelChoices({ classId: 'fighter' }, [], 4, asi('int'), known, hi).map((p) => p.field),
    ).toEqual(['asi']);
    expect(checkLevelChoices({ classId: 'fighter' }, [], 4, asi('str'), known, hi)).toEqual([]);
    // A level-3 spell is not allowed at character level 3.
    const p = checkLevelChoices(wiz, [], 3, { spellbook: ['fireball', 'shield'] }, known, scores);
    expect(p.map((x) => x.field)).toContain('spellbook');
    expect(
      applyAsis(scores, [
        { level: 4, hpGain: 5, asi: { mode: 'plus-one-one', first: 'int', second: 'con' } },
      ]),
    ).toMatchObject({ int: 17, con: 15 });
  });
});
