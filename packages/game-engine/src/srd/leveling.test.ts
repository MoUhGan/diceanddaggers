import { describe, expect, it } from 'vitest';
import { applyAsis, checkLevelChoices, levelNeeds, proficiencyBonusAt } from './leveling';
import { SPELLS } from './spells';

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

describe('leveling 6-20', () => {
  it('ASI levels per class, slots and Mystic Arcanum', () => {
    const asiAt = (classId: string) =>
      Array.from({ length: 19 }, (_, i) => i + 2).filter((l) => levelNeeds({ classId }, [], l).asi);
    expect(asiAt('fighter')).toEqual([4, 6, 8, 12, 14, 16, 19]);
    expect(asiAt('rogue')).toEqual([4, 8, 10, 12, 16, 19]);
    expect(asiAt('cleric')).toEqual([4, 8, 12, 16, 19]);
    expect(levelNeeds(wiz, [], 17)).toMatchObject({
      maxSpellLevel: 9,
      prepared: 22,
      proficiencyBonus: 6,
    });
    expect(levelNeeds({ classId: 'paladin' }, [], 17).maxSpellLevel).toBe(5);
    expect(levelNeeds({ classId: 'warlock' }, [], 9).maxSpellLevel).toBe(5);
    expect(levelNeeds({ classId: 'warlock' }, [], 11).arcanumLevel).toBe(6);
    expect(levelNeeds({ classId: 'warlock' }, [], 12).arcanumLevel).toBe(0);
    // Arcanum must be a Warlock spell of exactly that level.
    const lock = { classId: 'warlock' };
    const ok = (arcanum: string) =>
      checkLevelChoices(lock, [], 11, { arcanum, spells: [] }, known, scores).filter(
        (p) => p.field === 'arcanum',
      );
    expect(ok('wish')).toHaveLength(1); // level 9
    const sixth = levelNeeds(lock, [], 11);
    expect(sixth.arcanumLevel).toBe(6);
  });

  it('a wizard can walk 1 -> 20 with valid choices every level', () => {
    let history: Parameters<typeof levelNeeds>[1] = [];
    let book = ['magic-missile', 'shield', 'sleep', 'mage-armor', 'detect-magic', 'burning-hands'];
    let cantrips = ['light', 'mage-hand', 'ray-of-frost'];
    let s = { ...scores };
    for (let lvl = 2; lvl <= 20; lvl++) {
      const need = levelNeeds(wiz, history, lvl);
      const pool = SPELLS.filter((x) => x.classes.includes('wizard'));
      const add = pool
        .filter((x) => x.level >= 1 && x.level <= need.maxSpellLevel && !book.includes(x.id))
        .slice(0, need.spellbookAdd)
        .map((x) => x.id);
      const newBook = [...book, ...add];
      const newCantrips = pool
        .filter((x) => x.level === 0 && !cantrips.includes(x.id))
        .slice(0, need.newCantrips)
        .map((x) => x.id);
      const spells = pool
        .filter((x) => newBook.includes(x.id))
        .slice(0, need.prepared)
        .map((x) => x.id);
      const asi = need.asi
        ? { mode: 'plus-one-one' as const, first: 'con' as const, second: 'wis' as const }
        : undefined;
      const choices = {
        ...(need.subclassOptions.length ? { subclass: need.subclassOptions[0]?.id } : {}),
        ...(asi ? { asi } : {}),
        cantrips: newCantrips,
        spellbook: add,
        spells,
      };
      expect(
        checkLevelChoices(wiz, history, lvl, choices, { cantrips, spellbook: book }, s),
        `level ${lvl}`,
      ).toEqual([]);
      history = [...history, { level: lvl, hpGain: 4, ...choices }];
      book = newBook;
      cantrips = [...cantrips, ...newCantrips];
      s = applyAsis(scores, history);
    }
    expect(history).toHaveLength(19);
  });
});
