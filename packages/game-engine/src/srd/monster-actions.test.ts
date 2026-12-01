import { describe, expect, it } from 'vitest';
import {
  conditionalDamageLabel,
  creatureSpeedFt,
  hitDamage,
  monsterActions,
  monsterForCombatant,
  parseMonsterAction,
  walkSpeedFt,
} from './monster-actions';
import { MONSTERS } from './monsters';

describe('monster actions', () => {
  it('parses attacks, damage dice and saves', () => {
    expect(
      parseMonsterAction(
        'Bite. Melee Attack Roll: +5, reach 5 ft. Hit: 10 (2d6 + 3) Slashing damage plus 3 (1d6) Acid damage.',
        'action',
      ),
    ).toMatchObject({
      name: 'Bite',
      toHit: 5,
      kind: 'melee',
      damage: [
        { dice: '2d6+3', type: 'Slashing' },
        { dice: '1d6', type: 'Acid' },
      ],
    });
    expect(
      parseMonsterAction(
        'Fire Breath (Recharge 5–6). Dexterity Saving Throw: DC 13, each creature in a 15-foot Cone. Failure: 24 (7d6) Fire damage. Success: Half damage.',
        'action',
      ),
    ).toMatchObject({
      toHit: null,
      save: { ability: 'Dexterity', dc: 13 },
      damage: [{ dice: '7d6' }],
    });
    expect(
      parseMonsterAction(
        'Bite. Melee Attack Roll: +4, reach 5 ft. Hit: 1 Piercing damage.',
        'action',
      ).damage,
    ).toEqual([{ dice: '1', type: 'Piercing' }]);
  });

  it('finds the creature behind numbered combatants', () => {
    expect(monsterForCombatant('Bandit 3')?.name).toBe('Bandit');
    expect(monsterForCombatant('Wolf')?.name).toBe('Wolf');
    expect(monsterForCombatant('Not A Monster')).toBeNull();
  });

  it('every SRD attack has a usable roll', () => {
    const attacks = MONSTERS.flatMap((m) => monsterActions(m)).filter((a) => a.toHit !== null);
    expect(attacks.length).toBeGreaterThan(300);
    expect(attacks.every((a) => Number.isInteger(a.toHit))).toBe(true);
    const dice = attacks.flatMap((a) => a.damage.map((d) => d.dice));
    expect(dice.every((d) => /^(\d+d\d+([+-]\d+)?|\d+)$/.test(d))).toBe(true);
  });
});

describe('crits, resistances, concentration', () => {
  it('doubles dice only, applies resistances, computes the DC', async () => {
    const { critDamage, adjustDamage, concentrationDc } = await import('./monster-actions');
    expect(critDamage('2d6+3')).toBe('4d6+3');
    expect(critDamage('1d8+2d6+1')).toBe('2d8+4d6+1');
    const ghost = { resistances: ['Fire'], immunities: ['Poison'], vulnerabilities: ['Radiant'] };
    expect(adjustDamage(9, 'Fire', ghost).amount).toBe(4);
    expect(adjustDamage(9, 'Poison', ghost).amount).toBe(0);
    expect(adjustDamage(9, 'Radiant', ghost).amount).toBe(18);
    expect(adjustDamage(9, 'Cold', ghost).amount).toBe(9);
    expect(concentrationDc(7)).toBe(10);
    expect(concentrationDc(30)).toBe(15);
  });
});

describe('encounter difficulty', () => {
  it('matches the SRD example: five level 3 characters, moderate = 1,125 XP', async () => {
    const { encounterDifficulty } = await import('./encounter');
    const d = encounterDifficulty([3, 3, 3, 3, 3], 1100);
    expect(d.budget.moderate).toBe(1125);
    expect(d.rating).toBe('Moderate');
    expect(encounterDifficulty([1, 1, 1, 1], 500).rating).toBe('Beyond high');
  });
});

describe('walkSpeedFt (monster movement on its turn)', () => {
  it('reads the walking speed that leads the SRD speed line', () => {
    expect(walkSpeedFt('30 ft.')).toBe(30);
    expect(walkSpeedFt('10 ft., Fly 90 ft. (hover)')).toBe(10);
    expect(walkSpeedFt('Swim 40 ft.')).toBeNull();
    expect(walkSpeedFt(undefined)).toBeNull();
  });
});

describe('conditional damage (owner report 2026-12-01)', () => {
  const facts = {
    advantage: false,
    selfBloodied: false,
    targetBloodied: false,
    targetGrappled: false,
  };
  const action = (monster: string, name: string) => {
    const m = monsterForCombatant(monster);
    const a = m ? monsterActions(m).find((x) => x.name === name) : undefined;
    if (!a) throw new Error(monster + ' ' + name);
    return a;
  };
  it("a goblin's Scimitar adds its 1d4 only with Advantage", () => {
    const a = action('Goblin Warrior', 'Scimitar');
    expect(a.damage).toEqual([{ dice: '1d6+2', type: 'Slashing' }]);
    expect(hitDamage(a, facts)).toEqual([{ dice: '1d6+2', type: 'Slashing' }]);
    expect(hitDamage(a, { ...facts, advantage: true })).toEqual([
      { dice: '1d6+2', type: 'Slashing' },
      { dice: '1d4', type: 'Slashing' },
    ]);
    expect(conditionalDamageLabel(a)).toBe(' (+1d4 Slashing if the attack roll had Advantage)');
  });
  it('a Bloodied swarm deals its smaller damage instead', () => {
    const lines = MONSTERS.flatMap((m) =>
      monsterActions(m).filter((a) => a.extraDamage.some((x) => /swarm is Bloodied/.test(x.when))),
    );
    expect(lines.length).toBeGreaterThan(0);
    const a = lines[0];
    if (!a) return;
    expect(a.damage).toHaveLength(1);
    const alt = a.extraDamage[0];
    expect(alt?.instead).toBe(true);
    expect(hitDamage(a, { ...facts, selfBloodied: true })).toEqual([
      { dice: alt?.dice, type: alt?.type },
    ]);
  });
  it('a charge bonus (moving 20+ feet) is never added by itself', () => {
    const charged = MONSTERS.flatMap((m) =>
      monsterActions(m).filter((a) => a.extraDamage.some((x) => /moved 20[+] feet/.test(x.when))),
    );
    expect(charged.length).toBeGreaterThan(0);
    for (const a of charged) expect(hitDamage(a, { ...facts, advantage: true })).toEqual(a.damage);
  });
  it('a flying-only creature moves at its fly speed', () => {
    expect(creatureSpeedFt({ speed: '0 ft., Fly 60 ft.' } as never)).toBe(60);
  });
});
