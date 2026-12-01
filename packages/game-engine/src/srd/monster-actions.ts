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
/**
 * Damage that only counts sometimes (owner report 2026-12-01: a goblin's Scimitar added its
 * "plus 2 (1d4) if the attack roll had Advantage" on every hit). `instead`: it replaces the
 * normal damage ("…, or 11 (2d8 + 2) … if the swarm is Bloodied") rather than adding to it.
 */
export type ConditionalDamage = MonsterDamage & { when: string; instead: boolean };
export type MonsterAction = {
  name: string;
  /** Attack roll bonus (+4), or null for save/other actions. */
  toHit: number | null;
  kind: 'melee' | 'ranged' | 'melee or ranged' | null;
  /** The damage every hit deals. */
  damage: MonsterDamage[];
  /** Damage that applies only when its condition holds (see conditionalDamageApplies). */
  extraDamage: ConditionalDamage[];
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
  const extraDamage: ConditionalDamage[] = [];
  for (const m of line.matchAll(DICE_DAMAGE)) {
    const part = { dice: toExpr(m[1] ?? ''), type: m[2] ?? '' };
    const at = m.index ?? 0;
    const before = line.slice(Math.max(0, at - 40), at);
    const after = line.slice(at + m[0].length);
    // "… damage if the attack roll had Advantage." / "…, or 11 (2d8 + 2) … if …"
    const ifAfter = /^ *if ([^.]*?)(?:--|[.]|$)/.exec(after);
    // "If the target is … and the boar moved 20+ feet …, the target takes an extra 3 (1d6) …"
    const sentence = line.slice(0, at).split(/[.] +/).at(-1) ?? '';
    const ifBefore = / takes an extra *$/.test(before) ? /^If ([^,]*)/.exec(sentence) : null;
    const when = ifAfter?.[1] ?? ifBefore?.[1];
    if (when) {
      extraDamage.push({ ...part, when: when.trim(), instead: /(,|--) *or *$/.test(before) });
    } else damage.push(part);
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
    extraDamage,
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

/** What is known about one hit, to decide a creature's conditional damage. */
export type HitFacts = {
  /** The attack roll had Advantage. */
  advantage: boolean;
  /** The attacker / the target is Bloodied (at half its HP or less). */
  selfBloodied: boolean;
  targetBloodied: boolean;
  /** The target has the Grappled condition. */
  targetGrappled: boolean;
};

/**
 * Whether a conditional part counts for this hit. Only conditions the game can know are
 * applied (Advantage, Bloodied, Grappled); others (a 20-foot charge, ending a turn inside an
 * object) never apply automatically: the DM adds them by hand.
 */
export function conditionalDamageApplies(when: string, f: HitFacts): boolean {
  const w = when.toLowerCase();
  if (/had advantage/.test(w)) return f.advantage;
  if (/^the target is bloodied$/.test(w)) return f.targetBloodied;
  if (/^the [a-z ]+ is bloodied$/.test(w)) return f.selfBloodied;
  if (/^the target is grappled by/.test(w)) return f.targetGrappled;
  return false;
}

/** " (+1d4 Slashing if the attack roll had Advantage)" for a menu label; '' if none. */
export function conditionalDamageLabel(a: Pick<MonsterAction, 'extraDamage'>): string {
  return a.extraDamage
    .map((x) => ` (${x.instead ? 'or ' : '+'}${x.dice} ${x.type} if ${x.when})`)
    .join('');
}

/** The damage of one hit: the normal parts, with the conditional ones that apply. */
export function hitDamage(
  a: Pick<MonsterAction, 'damage' | 'extraDamage'>,
  f: HitFacts,
): MonsterDamage[] {
  let out = a.damage.map((d) => ({ dice: d.dice, type: d.type }));
  for (const x of a.extraDamage) {
    if (!conditionalDamageApplies(x.when, f)) continue;
    const part = { dice: x.dice, type: x.type };
    if (x.instead) {
      // Replaces the normal part of the same type (or the first one).
      const i = Math.max(
        0,
        out.findIndex((d) => d.type === x.type),
      );
      out = out.length ? out.map((d, j) => (j === i ? part : d)) : [part];
    } else out.push(part);
  }
  return out;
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
  const all = [...(m.speed ?? '').matchAll(/([0-9]+) *ft/gi)].map((x) => Number(x[1]));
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
