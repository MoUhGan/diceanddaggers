import { randomInt } from 'node:crypto';
import {
  adjustDamage,
  critDamage,
  deriveSheet,
  hitDamage,
  monsterActions,
  monsterForCombatant,
  offhandRefusal,
  rageDamage,
  monsterActionTargeting,
  rollDice,
  spellEffect,
  spellTargeting,
  tokenGapCells,
  trueStrike,
  weaponTargeting,
  withHomebrew,
  WEAPONS,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
  type SpellDef,
  type Targeting,
} from '@vtt/game-engine';
import {
  CharacterBuildSchema,
  CharacterResources,
  EMPTY_RESOURCES,
  LevelEntrySchema,
  type CombatActCommand,
  type RollEntry,
} from '@vtt/shared';
import { asEngineHomebrew, loadHomebrew } from '../homebrew/homebrew-routes.js';
import type { Queryable } from '../security/campaign-access.js';
import { knockdownRule, recordDeath } from './deaths.js';
import type { CanonicalCombat, CanonicalCombatant } from './combat-commands.js';
import type { Rejection } from './command-pipeline.js';

/**
 * One-click combat (owner decision 2026-11-18, Phase B): the server resolves an attack, a
 * spell or a monster action against its targets. It spends the action economy (and the
 * spell slot), rolls to hit against each target's real AC or rolls each target's saving
 * throw, rolls the damage or healing, applies resistances, and changes HP. Every roll is
 * recorded in the roll log. The HP before is kept so the DM can undo it.
 */

type Resolve = Extract<CombatActCommand['payload'], { action: 'resolve' }>;
type EconomyKind = 'attack' | 'action' | 'bonus' | 'reaction';
const reject = (code: Rejection['reject'], message: string): Rejection => ({
  reject: code,
  message,
});

const ABILITY_KEY: Record<string, 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'> = {
  Strength: 'str',
  Dexterity: 'dex',
  Constitution: 'con',
  Intelligence: 'int',
  Wisdom: 'wis',
  Charisma: 'cha',
};
const mod = (score: unknown) =>
  typeof score === 'number' && Number.isFinite(score) ? Math.floor((score - 10) / 2) : 0;
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const has = (c: CanonicalCombatant, cond: string) =>
  c.conditions.some((x) => x.toLowerCase() === cond);

/**
 * Advantage / Disadvantage on an attack roll from the SRD 5.2.1 conditions (and the player's
 * own choice): any of each cancels out. `why` explains it for the DM's log.
 */
export function attackEdge(
  chosen: 'normal' | 'adv' | 'dis',
  attacker: CanonicalCombatant,
  target: CanonicalCombatant,
  close: boolean,
  melee: boolean,
  /** Beyond the weapon's normal range (SRD: Disadvantage). */
  long = false,
): { edge: 'normal' | 'adv' | 'dis'; why: string } {
  const adv: string[] = [];
  const dis: string[] = [];
  if (chosen === 'adv') adv.push('chosen');
  if (chosen === 'dis') dis.push('chosen');
  for (const c of ['blinded', 'frightened', 'poisoned', 'prone', 'restrained']) {
    if (has(attacker, c)) dis.push(`${attacker.name} is ${c}`);
  }
  if (has(attacker, 'invisible')) adv.push(`${attacker.name} is invisible`);
  for (const c of ['blinded', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious']) {
    if (has(target, c)) adv.push(`${target.name} is ${c}`);
  }
  if (has(target, 'invisible')) dis.push(`${target.name} is invisible`);
  if (has(target, 'dodging')) dis.push(`${target.name} is dodging`);
  if (has(target, 'prone')) (close ? adv : dis).push(`${target.name} is prone`);
  if (!melee && close) dis.push('ranged attack within 5 ft');
  if (long) dis.push('long range');
  const edge =
    adv.length && dis.length ? 'normal' : adv.length ? 'adv' : dis.length ? 'dis' : 'normal';
  const why = [
    adv.length ? `advantage: ${adv.join(', ')}` : '',
    dis.length ? `disadvantage: ${dis.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ');
  return { edge, why: why ? `; ${why}${adv.length && dis.length ? ' (they cancel)' : ''}` : '' };
}

// ---- Shared with the combat commands -----------------------------------------------------

/** A dead player character (three failed death saves): only a revival brings it back. */
export const isDeadPc = (x: CanonicalCombatant) =>
  !!x.pcOwnerProfileId && x.hpCurrent === 0 && x.death.failures >= 3;

export type HpSource = { by: string; with: string; type: string; round: number };

/**
 * Change a combatant's HP: damage comes off temporary HP first; death saves as the SRD says
 * (SRD 5.2.1 "Dropping to 0 Hit Points", owner request 2026-11-20):
 * - damage while at 0 HP is one failed death save, a critical hit two;
 * - damage that leaves at least the hit point maximum over after reaching 0 kills outright
 *   (also when already at 0 HP);
 * - healing brings a dying character back and clears its saves; a DEAD one is not healed.
 * Dropping to 0 counts a knockdown (and, under the Exhaustion house rule, gives a level).
 * A death is recorded for the Memorial.
 */
export async function applyHp(
  tx: Queryable,
  x: CanonicalCombatant,
  change: number,
  opts: { crit?: boolean; source?: HpSource } = {},
): Promise<void> {
  if (x.hpMax === null) return;
  if (change > 0 && isDeadPc(x)) return;
  const absorbed = change < 0 ? Math.min(x.tempHp, -change) : 0;
  const delta = change + absorbed;
  const temp = x.tempHp - absorbed;
  const before = x.hpCurrent ?? x.hpMax;
  const after = Math.max(0, Math.min(x.hpMax, before + delta));
  const pc = !!x.pcOwnerProfileId;
  if (pc && change < 0 && opts.source) {
    await tx.query(`UPDATE combatants SET last_hit = $2::jsonb WHERE id = $1`, [
      x.id,
      JSON.stringify({ ...opts.source, amount: -change }),
    ]);
  }
  if (after > 0) {
    await tx.query(
      `UPDATE combatants SET death_successes = 0, death_failures = 0, death_last_roll = NULL WHERE id = $1`,
      [x.id],
    );
    x.death = { successes: 0, failures: 0, lastRoll: null };
    // A hero back on their feet: if the party falls again, the DM decides again.
    if (pc && before === 0) {
      await tx.query(
        `UPDATE combat_encounters SET outcome_ack = NULL
          WHERE id = (SELECT encounter_id FROM combatants WHERE id = $1)`,
        [x.id],
      );
    }
  } else if (pc && delta < 0 && x.death.failures < 3) {
    // Massive damage: what is left after reaching 0 HP is at least the HP maximum.
    const overflow = before > 0 ? -delta - before : -delta;
    const massive = overflow >= x.hpMax;
    const add = massive ? 3 : before > 0 ? 0 : opts.crit ? 2 : 1;
    if (add > 0) {
      await tx.query(
        `UPDATE combatants SET death_failures = LEAST(3, death_failures + $2) WHERE id = $1`,
        [x.id, add],
      );
      const failures = Math.min(3, x.death.failures + add);
      x.death = { ...x.death, failures };
      if (failures >= 3) {
        await recordDeath(tx, x.id, massive ? 'massive' : 'damage');
      }
    }
    if (before > 0 && !massive) await knockedDown(tx, x);
  }
  if (x.pcOwnerProfileId && x.actorId) {
    await tx.query(
      `UPDATE actors SET hp_current = GREATEST(0, LEAST(hp_max, hp_current + $2)), temp_hp = $3,
              version = version + 1, updated_at = now() WHERE id = $1`,
      [x.actorId, delta, temp],
    );
  } else {
    await tx.query(
      `UPDATE combatants SET hp_current = GREATEST(0, LEAST(hp_max, COALESCE(hp_current, hp_max) + $2)),
              temp_hp = $3
        WHERE id = $1`,
      [x.id, delta, temp],
    );
  }
  // An enemy dropped to 0 by someone's attack or spell: the log line says who (the banner).
  if (!pc && before > 0 && after === 0 && opts.source) {
    x.downedBy = { by: opts.source.by, with: opts.source.with };
  }
  // Keep the in-memory copy current for a second hit in the same action.
  x.hpCurrent = after;
  x.tempHp = temp;
}

/**
 * A character just dropped to 0 HP: count it (the rising-DC house rule reads the count) and,
 * under the Exhaustion house rule, add a level ("Exhaustion 2").
 */
async function knockedDown(tx: Queryable, x: CanonicalCombatant): Promise<void> {
  const row = (
    await tx.query<{ knockdowns: number; campaign_id: string }>(
      `UPDATE combatants SET knockdowns = knockdowns + 1 WHERE id = $1
        RETURNING knockdowns, campaign_id`,
      [x.id],
    )
  ).rows[0];
  if (!row || (await knockdownRule(tx, row.campaign_id)) !== 'exhaustion') return;
  const current = x.conditions.find((c) => /^exhaustion\b/i.test(c));
  const level = Math.min(6, (Number(/\d+/.exec(current ?? '')?.[0]) || 0) + 1);
  const conditions = [
    ...x.conditions.filter((c) => !/^exhaustion\b/i.test(c)),
    `Exhaustion ${level}`,
  ];
  await tx.query(`UPDATE combatants SET conditions = $2::jsonb WHERE id = $1`, [
    x.id,
    JSON.stringify(conditions),
  ]);
  x.conditions = conditions;
}

/** Spend part of a combatant's turn; a refusal when it is already used. */
export async function spendEconomy(
  tx: Queryable,
  x: CanonicalCombatant,
  kind: EconomyKind,
  note: string,
): Promise<Rejection | null> {
  const e = x.economy;
  const used = (what: string) =>
    reject('VALIDATION_FAILED', `${x.name} has already used ${what} this turn.`);
  if (kind === 'attack') {
    if (e.attacksLeft > 0) {
      await tx.query(`UPDATE combatants SET attacks_left = attacks_left - 1 WHERE id = $1`, [x.id]);
      e.attacksLeft -= 1;
    } else if (!e.actionUsed) {
      await tx.query(`UPDATE combatants SET action_used = true, attacks_left = $2 WHERE id = $1`, [
        x.id,
        Math.max(0, e.attacksPerAction - 1),
      ]);
      e.actionUsed = true;
      e.attacksLeft = Math.max(0, e.attacksPerAction - 1);
    } else return used('its action (no attacks left)');
  } else if (kind === 'action') {
    if (e.actionUsed) return used('its action');
    await tx.query(`UPDATE combatants SET action_used = true, attacks_left = 0 WHERE id = $1`, [
      x.id,
    ]);
    e.actionUsed = true;
  } else if (kind === 'bonus') {
    if (e.bonusUsed) return used('its bonus action');
    await tx.query(`UPDATE combatants SET bonus_used = true WHERE id = $1`, [x.id]);
    e.bonusUsed = true;
  } else {
    if (e.reactionUsed) return used('its reaction');
    await tx.query(
      `UPDATE combatants SET reaction_used = true,
              free_rolls = free_rolls + CASE WHEN $2 THEN 2 ELSE 0 END WHERE id = $1`,
      [x.id, x.pcOwnerProfileId !== null],
    );
    e.reactionUsed = true;
  }
  await tx.query(`UPDATE combatants SET turn_log = turn_log || $2::jsonb WHERE id = $1`, [
    x.id,
    JSON.stringify([{ kind, note }]),
  ]);
  return null;
}

// ---- Who is who ---------------------------------------------------------------------------

type ActorRow = {
  id: string;
  ability_scores: Record<string, unknown>;
  sheet_data: Record<string, unknown>;
  armor_class: number | null;
};

export async function loadActors(tx: Queryable, campaignId: string, ids: string[]) {
  const out = new Map<string, ActorRow & { d: DerivedSheet | null }>();
  if (!ids.length) return out;
  const rows = await tx.query<ActorRow>(
    `SELECT id, ability_scores, sheet_data, armor_class FROM actors
      WHERE campaign_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
    [campaignId, ids],
  );
  const hb = asEngineHomebrew((await loadHomebrew(tx, campaignId)).homebrew);
  for (const r of rows.rows) {
    const build = CharacterBuildSchema.safeParse(r.sheet_data.build);
    const levels = LevelEntrySchema.array().safeParse(r.sheet_data.levels ?? []);
    let d: DerivedSheet | null = null;
    if (build.success) {
      try {
        d = withHomebrew(hb, () =>
          deriveSheet(
            build.data as CharacterBuild,
            (levels.success ? levels.data : []) as LevelEntry[],
          ),
        );
      } catch {
        d = null;
      }
    }
    out.set(r.id, { ...r, d });
  }
  return out;
}

/**
 * Rage Damage (SRD 5.2.1): while Raging, a Strength-based weapon attack deals extra damage
 * (+2, +3 at level 9, +4 at 16). Finesse weapons count when Strength is the better score.
 */
function withRage(
  dmg: { dice: string; type: string },
  attacker: Pick<CanonicalCombatant, 'conditions'>,
  d: Pick<DerivedSheet, 'level' | 'modifiers'>,
  weapon: string,
): { dice: string; type: string } {
  if (!attacker.conditions.includes('Raging')) return dmg;
  const w = WEAPONS.find((x) => x.name === weapon);
  if (!w || w.kind === 'ranged') return dmg;
  if (w.finesse && d.modifiers.dex > d.modifiers.str) return dmg;
  return { ...dmg, dice: `${dmg.dice}+${rageDamage(d.level)}` };
}

const spellCost = (s: SpellDef): EconomyKind =>
  /^bonus action/i.test(s.castingTime)
    ? 'bonus'
    : /^reaction/i.test(s.castingTime)
      ? 'reaction'
      : 'action';

/** "2d6+3 Slashing" → { dice: "2d6+3", type: "Slashing" }. */
const splitDamage = (s: string) => ({
  dice: s.split(' ')[0] ?? '1',
  type: s.split(' ').slice(1).join(' '),
});

// ---- The resolution -----------------------------------------------------------------------

export async function resolveAction(args: {
  tx: Queryable;
  campaignId: string;
  combat: CanonicalCombat;
  encounterId: string;
  profileId: string;
  manage: boolean;
  p: Resolve;
}): Promise<{ rolls: RollEntry[] } | Rejection> {
  const { tx, campaignId, combat, encounterId, profileId, manage, p } = args;
  const find = (id: string) => combat.combatants.find((x) => x.id === id.toLowerCase());
  const attacker = find(p.attackerId);
  if (!attacker || (!manage && attacker.isHidden))
    return reject('NOT_FOUND', 'That combatant is not in this combat.');
  if (!manage) {
    if (attacker.pcOwnerProfileId !== profileId)
      return reject('FORBIDDEN', 'You can only act for your own character.');
    if (!p.asReaction && combat.activeCombatantId !== attacker.id) {
      return reject(
        'FORBIDDEN',
        'You can act on your turn (opportunity attacks use your reaction).',
      );
    }
  }
  const targets = p.targetIds.map(find);
  if (targets.some((t) => !t || (!manage && t.isHidden))) {
    return reject('NOT_FOUND', 'That target is not in this combat.');
  }
  const ts = targets as CanonicalCombatant[];
  const actors = await loadActors(
    tx,
    campaignId,
    [attacker, ...ts].flatMap((x) => (x.actorId && x.pcOwnerProfileId ? [x.actorId] : [])),
  );
  const me = attacker.actorId ? actors.get(attacker.actorId) : undefined;
  const secret = manage && p.secret;
  const mode = secret ? 'dm_only' : 'public';
  const rolls: RollEntry[] = [];
  const roll = async (expression: string, reason: string) => {
    const r = await recordRoll(tx, campaignId, profileId, expression, reason, mode);
    rolls.push(r.entry);
    return r;
  };

  // What is being used, and what it costs.
  type Plan = {
    name: string;
    cost: EconomyKind | null;
    toHit: number | null;
    damage: { dice: string; type: string }[];
    save: { ability: string; dc: number; half: boolean } | null;
    heal: string | null;
    /** A creature's damage for one hit, with its conditional parts ("if it had Advantage"). */
    hitParts?: (t: CanonicalCombatant, advantage: boolean) => { dice: string; type: string }[];
    slotLevel: number;
    /** How it reaches: melee, ranged, or either (thrown weapons, "Melee or Ranged"). */
    reach: 'melee' | 'ranged' | 'either';
    /** How far it goes; null when that is the DM's call. */
    range: Targeting | null;
  };
  const weaponReach = (name: string): Plan['reach'] => {
    const t = weaponTargeting(name);
    if (!t || t.longFt === undefined) return 'melee';
    return t.reachFt ? 'either' : 'ranged';
  };
  let plan: Plan;
  if (p.use.kind === 'monster') {
    const m = monsterForCombatant(attacker.statBlock ?? attacker.name);
    const use = p.use;
    const a = m ? monsterActions(m).find((x) => x.name === use.name) : undefined;
    if (!a)
      return reject('VALIDATION_FAILED', `${attacker.name} has no action called ${p.use.name}.`);
    plan = {
      name: a.name,
      cost: p.asReaction
        ? 'reaction'
        : a.section === 'bonus'
          ? 'bonus'
          : a.section === 'reaction'
            ? 'reaction'
            : a.section === 'legendary'
              ? null
              : a.toHit !== null
                ? 'attack'
                : 'action',
      toHit: a.toHit,
      damage: a.damage,
      hitParts: (t, advantage) => {
        const bloodied = (x: CanonicalCombatant) =>
          x.hpMax !== null && x.hpCurrent !== null && x.hpCurrent <= x.hpMax / 2;
        return hitDamage(a, {
          advantage,
          selfBloodied: bloodied(attacker),
          targetBloodied: bloodied(t),
          targetGrappled: has(t, 'grappled'),
        });
      },
      save: a.save
        ? { ability: a.save.ability, dc: a.save.dc, half: /Success: Half damage/i.test(a.text) }
        : null,
      heal: null,
      slotLevel: 0,
      reach: a.kind === 'melee' ? 'melee' : a.kind === 'ranged' ? 'ranged' : 'either',
      range: monsterActionTargeting(a.text),
    };
  } else {
    const d = me?.d;
    if (!d)
      return reject(
        'VALIDATION_FAILED',
        'Build this character in the character builder to use one-click attacks.',
      );
    if (p.use.kind === 'weapon') {
      const use = p.use;
      const w = d.attacks.find((x) => x.name === use.name);
      if (!w) return reject('VALIDATION_FAILED', `${attacker.name} has no ${p.use.name}.`);
      if (use.offhand) {
        if (!combat.offhandAttacks) {
          return reject('VALIDATION_FAILED', 'The DM has switched off-hand attacks off.');
        }
        const no = offhandRefusal(attacker.economy.log, d.attacks, w);
        if (no) return reject('VALIDATION_FAILED', no);
      }
      plan = {
        name: use.offhand ? `${w.name} (off-hand)` : w.name,
        cost: p.asReaction ? 'reaction' : use.offhand ? 'bonus' : 'attack',
        toHit: w.bonus,
        damage: [
          withRage(
            splitDamage(use.offhand && w.offhandDamage ? w.offhandDamage : w.damage),
            attacker,
            d,
            w.name,
          ),
        ],
        save: null,
        heal: null,
        slotLevel: 0,
        reach: weaponReach(w.name),
        range: weaponTargeting(w.name) ?? { rangeFt: 5 },
      };
    } else {
      const use = p.use;
      const s = [...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum].find(
        (x) => x.id === use.id,
      );
      const sc = d.spellcasting;
      if (!s || !sc) return reject('VALIDATION_FAILED', `${attacker.name} cannot cast that spell.`);
      const fx = spellEffect(s, d.level);
      const abilityMod = sc.attackBonus - d.proficiencyBonus;
      plan = {
        name: s.name,
        cost: spellCost(s),
        toHit: fx.attack ? sc.attackBonus : null,
        damage: fx.damage ? [fx.damage] : [],
        save: fx.save
          ? { ability: fx.save, dc: sc.saveDc, half: /half as much damage/i.test(s.description) }
          : null,
        heal: fx.heal
          ? `${fx.heal.dice}${fx.heal.addModifier && abilityMod ? signed(abilityMod) : ''}`
          : null,
        slotLevel: s.level,
        reach: fx.attack ?? 'ranged',
        range: spellTargeting(s),
      };
      if (s.id === 'true-strike') {
        const weapon = use.weapon ?? d.attacks[0]?.name ?? '';
        const ts = trueStrike(d, weapon);
        if (!ts) return reject('VALIDATION_FAILED', 'True Strike needs a weapon you carry.');
        plan = {
          ...plan,
          ...ts,
          name: `${s.name} (${weapon})`,
          reach: weaponReach(weapon),
          range: weaponTargeting(weapon) ?? { rangeFt: 5 },
        };
      }
      // The spell slot (one per spell; the SRD's one-slot-per-turn rule is the DM's call).
      if (s.level > 0 && me) {
        const res = CharacterResources.safeParse(me.sheet_data.resources);
        const r = res.success ? res.data : { ...EMPTY_RESOURCES };
        const max = sc.slotsByLevel[s.level - 1] ?? 0;
        const used = r.slotsUsed[s.level - 1] ?? 0;
        if (used >= max)
          return reject('VALIDATION_FAILED', `No level ${s.level} spell slots left.`);
        const slots = [...r.slotsUsed];
        while (slots.length < s.level) slots.push(0);
        slots[s.level - 1] = used + 1;
        await tx.query(
          `UPDATE actors SET sheet_data = jsonb_set(sheet_data, '{resources}', $2::jsonb),
                  version = version + 1, updated_at = now() WHERE id = $1`,
          [me.id, JSON.stringify({ ...r, slotsUsed: slots })],
        );
      }
    }
  }
  // Where everyone stands. A fighter not linked to its token is found by its character, or by a
  // name only one token on the map has, so its distance still counts (playtest 2026-12-20:
  // daggers hit from across the map).
  const where = new Map<string, { x: number; y: number; size: number; upc: number }>();
  for (const row of (
    await tx.query<{ id: string; x: string; y: string; w: string; h: string; upc: string }>(
      `SELECT DISTINCT ON (c.id) c.id, t.position_x::text AS x, t.position_y::text AS y,
              t.width_cells::text AS w, t.height_cells::text AS h, s.grid_units_per_cell::text AS upc
         FROM combatants c
         JOIN campaign_state cs ON cs.campaign_id = c.campaign_id
         JOIN scenes s ON s.id = cs.active_scene_id
         JOIN tokens t ON t.scene_id = s.id AND (
              t.id = c.token_id
              OR (c.actor_id IS NOT NULL AND t.actor_id = c.actor_id)
              OR (c.token_id IS NULL AND c.actor_id IS NULL AND t.label = c.name
                  AND (SELECT count(*) FROM tokens o WHERE o.scene_id = s.id AND o.label = c.name) = 1))
        WHERE c.id = ANY($1::uuid[])
        ORDER BY c.id, (t.id = c.token_id) DESC NULLS LAST`,
      [[attacker.id, ...ts.map((t) => t.id)]],
    )
  ).rows) {
    where.set(row.id, {
      x: Number(row.x),
      y: Number(row.y),
      size: Math.max(Number(row.w), Number(row.h)) || 1,
      upc: Number(row.upc) || 5,
    });
  }
  /** Feet between two creatures' edges (grid squares, diagonals count 1), or null if unknown. */
  const gapFt = (a: CanonicalCombatant, b: CanonicalCombatant): number | null => {
    const pa = where.get(a.id);
    const pb = where.get(b.id);
    return pa && pb ? tokenGapCells(pa, pa.size, pb, pb.size) * pa.upc : null;
  };
  const range = plan.range;
  // Out of reach is refused here, whatever the screen allowed. Not for a reaction: the target
  // is already leaving. Areas are placed on the map, and 0 or no range is not a distance.
  if (range?.rangeFt && !range.area && !p.asReaction) {
    const far = Math.max(range.longFt ?? range.rangeFt, range.reachFt ?? 0);
    for (const t of ts) {
      const gap = t.id === attacker.id ? null : gapFt(attacker, t);
      if (gap !== null && gap > far) {
        return reject(
          'VALIDATION_FAILED',
          `${t.name} is ${gap} ft away. ${plan.name} reaches ${far} ft: move closer first.`,
        );
      }
    }
  }
  if (plan.cost) {
    const no = await spendEconomy(
      tx,
      attacker,
      plan.cost,
      p.use.kind === 'spell' ? `spell:${plan.slotLevel}:${plan.name}` : plan.name,
    );
    if (no) return no;
  }

  // HP before, for the DM's undo.
  await tx.query(`UPDATE combat_encounters SET last_undo = $2::jsonb WHERE id = $1`, [
    encounterId,
    JSON.stringify(
      ts.map((t) => ({
        id: t.id,
        actorId: t.pcOwnerProfileId ? t.actorId : null,
        hp: t.hpCurrent,
        temp: t.tempHp,
        ds: t.death.successes,
        df: t.death.failures,
      })),
    ),
  ]);

  const acOf = (t: CanonicalCombatant): number => {
    if (t.pcOwnerProfileId && t.actorId) {
      const a = actors.get(t.actorId);
      return a?.d?.armorClass ?? a?.armor_class ?? 10;
    }
    return monsterForCombatant(t.statBlock ?? t.name)?.ac ?? 10;
  };
  const saveOf = (t: CanonicalCombatant, ability: string): number => {
    const key = ABILITY_KEY[ability] ?? 'dex';
    if (t.pcOwnerProfileId && t.actorId) {
      const a = actors.get(t.actorId);
      return a?.d?.saves.find((s) => s.ability === key)?.bonus ?? mod(a?.ability_scores[key]);
    }
    return mod(monsterForCombatant(t.statBlock ?? t.name)?.abilities[key]);
  };
  const coverBonus = p.cover === 'half' ? 2 : p.cover === 'three-quarters' ? 5 : 0;
  /** Roll the damage (doubled dice on a crit), with the target's resistances. */
  const damage = (
    t: CanonicalCombatant,
    crit: boolean,
    factor: number,
    parts: { dice: string; type: string }[] = plan.damage,
  ) =>
    dealDamage({
      tx,
      roll,
      attacker,
      t,
      name: plan.name,
      damage: parts,
      crit,
      factor,
      round: combat.round,
    });
  /** Hits whose damage the player rolls with its own click. */
  const held: HeldHit[] = [];
  const log = (t: CanonicalCombatant, text: string, dmExtra: string) =>
    writeLog(tx, encounterId, combat.round, {
      text,
      dmText: `${text}${dmExtra}`,
      dmOnly: attacker.isHidden || t.isHidden || secret,
      down: takeDown(t),
    });

  // Save spells and area effects roll damage once for everyone (SRD); attacks roll per target.
  for (const t of ts) {
    if (plan.heal) {
      const r = await roll(plan.heal, `${attacker.name}'s ${plan.name} heals ${t.name}`);
      await applyHp(tx, t, r.total);
      await log(t, `${attacker.name}'s ${plan.name} heals ${t.name} for ${r.total}.`, hpNote(t));
    } else if (plan.toHit !== null) {
      const ac = acOf(t) + coverBonus;
      const gap = gapFt(attacker, t);
      const close = gap !== null ? gap <= 5 : plan.reach === 'melee';
      const melee = plan.reach === 'melee' || (plan.reach === 'either' && close);
      const long =
        !!range?.longFt &&
        gap !== null &&
        gap > (range.rangeFt ?? 0) &&
        !(range.reachFt && gap <= range.reachFt);
      const { edge, why } = attackEdge(p.edge, attacker, t, close, melee, long);
      const die = edge === 'adv' ? '2d20kh1' : edge === 'dis' ? '2d20kl1' : '1d20';
      const r = await roll(
        `${die}${signed(plan.toHit)}`,
        // Everyone sees this line, so no Armor Class here: the DM's own log line has it.
        `${attacker.name} attacks ${t.name} with ${plan.name}${edge === 'adv' ? ' (advantage)' : edge === 'dis' ? ' (disadvantage)' : ''}`,
      );
      const hit = r.nat === 20 || (r.nat !== 1 && r.total >= ac);
      // Paralyzed / Unconscious (SRD): a hit from within 5 feet is a Critical Hit.
      const autoCrit = hit && close && (has(t, 'paralyzed') || has(t, 'unconscious'));
      const crit = r.nat === 20 || autoCrit;
      const rolled = ` (rolled ${r.total} vs AC ${ac}${why})`;
      const parts = plan.hitParts ? plan.hitParts(t, edge === 'adv') : plan.damage;
      if (!hit) {
        await log(t, `${attacker.name} attacks ${t.name} with ${plan.name} and misses.`, rolled);
      } else if (parts.length && p.deferDamage) {
        held.push({ targetId: t.id, with: plan.name, damage: parts, crit, secret });
        await log(
          t,
          `${attacker.name} ${crit ? 'lands a critical hit on' : 'hits'} ${t.name} with ${plan.name}.`,
          rolled,
        );
      } else if (parts.length) {
        const dealt = await damage(t, crit, 1, parts);
        await log(
          t,
          `${attacker.name} ${crit ? 'lands a critical hit on' : 'hits'} ${t.name} with ${plan.name} for ${dealt}.${status(t)}`,
          `${rolled}${hpNote(t)}`,
        );
      } else {
        await log(t, `${attacker.name} hits ${t.name} with ${plan.name}.`, rolled);
      }
    } else if (plan.save) {
      const ability = plan.save.ability;
      const dex = ability === 'Dexterity';
      const autoFail =
        (ability === 'Strength' || dex) &&
        ['paralyzed', 'stunned', 'unconscious', 'petrified'].find((c) => has(t, c));
      const bonus = saveOf(t, ability) + (dex ? coverBonus : 0);
      const adv = dex && has(t, 'dodging');
      const dis = dex && has(t, 'restrained');
      const die = adv && !dis ? '2d20kh1' : dis && !adv ? '2d20kl1' : '1d20';
      const r = await roll(
        `${die}${bonus ? signed(bonus) : ''}`,
        `${t.name}: ${ability} save vs DC ${plan.save.dc} (${plan.name})${autoFail ? ` - fails: ${autoFail}` : ''}`,
      );
      const saved = !autoFail && r.total >= plan.save.dc;
      const rolled = ` (${ability} save ${r.total} vs DC ${plan.save.dc}${autoFail ? `, automatic failure: ${autoFail}` : adv && !dis ? ', advantage: Dodging' : dis && !adv ? ', disadvantage: Restrained' : ''})`;
      if (plan.damage.length && (!saved || plan.save.half)) {
        const dealt = await damage(t, false, saved ? 0.5 : 1);
        await log(
          t,
          `${t.name} ${saved ? 'partly resists' : 'is caught by'} ${attacker.name}'s ${plan.name} and takes ${dealt}.${status(t)}`,
          `${rolled}${hpNote(t)}`,
        );
      } else {
        await log(
          t,
          `${t.name} ${saved ? 'resists' : 'fails to resist'} ${attacker.name}'s ${plan.name}.`,
          rolled,
        );
      }
    } else if (plan.damage.length) {
      const dealt = await damage(t, false, 1);
      await log(
        t,
        `${attacker.name}'s ${plan.name} deals ${dealt} to ${t.name}.${status(t)}`,
        hpNote(t),
      );
    } else {
      await log(t, `${attacker.name} uses ${plan.name} on ${t.name}.`, '');
    }
  }
  if (held.length) {
    await tx.query(
      `UPDATE combatants SET pending_damage = pending_damage || $2::jsonb WHERE id = $1`,
      [attacker.id, JSON.stringify(held)],
    );
  }
  return { rolls };
}

/** A hit whose damage is still to be rolled (kept on the attacker's combatant row). */
export type HeldHit = {
  targetId: string;
  with: string;
  damage: { dice: string; type: string }[];
  crit: boolean;
  secret: boolean;
};
export const heldDice = (h: HeldHit): string =>
  h.damage.map((d) => (h.crit ? critDamage(d.dice) : d.dice)).join('+');
export function parseHeld(v: unknown): HeldHit[] {
  return Array.isArray(v) ? (v as HeldHit[]) : [];
}

/** "Goblin A falls!" / "Wren is down!" / "… is bloodied." (no numbers for the table). */
function status(t: CanonicalCombatant): string {
  if (t.hpMax === null || t.hpCurrent === null) return '';
  if (t.hpCurrent <= 0) return t.pcOwnerProfileId ? ` ${t.name} is down!` : ` ${t.name} falls!`;
  if (t.hpCurrent <= t.hpMax / 2) return ` ${t.name} is bloodied.`;
  return '';
}
const hpNote = (t: CanonicalCombatant) =>
  t.hpMax !== null && t.hpCurrent !== null ? ` [${t.name} ${t.hpCurrent}/${t.hpMax} HP]` : '';

/** Roll damage (doubled dice on a crit) against one target, with its resistances, and apply it. */
async function dealDamage(a: {
  tx: Queryable;
  roll: (expression: string, reason: string) => Promise<{ total: number }>;
  attacker: CanonicalCombatant;
  t: CanonicalCombatant;
  name: string;
  damage: { dice: string; type: string }[];
  crit: boolean;
  factor: number;
  round: number;
}): Promise<string> {
  const { t, crit } = a;
  let total = 0;
  // Why the damage differs from the dice (resistance, immunity, vulnerability), for the log.
  let rolled = 0;
  const notes: string[] = [];
  for (const dmg of a.damage) {
    const r = await a.roll(
      crit ? critDamage(dmg.dice) : dmg.dice,
      `${a.attacker.name}'s ${a.name}${crit ? ' (critical)' : ''}: ${dmg.type} to ${t.name}`,
    );
    let amount = Math.floor(r.total * a.factor);
    rolled += amount;
    const type = dmg.type.toLowerCase();
    const monster = t.pcOwnerProfileId ? null : monsterForCombatant(t.statBlock ?? t.name);
    if (monster) {
      const before = amount;
      amount = adjustDamage(amount, dmg.type, monster).amount;
      if (amount === 0 && before > 0) notes.push(`${t.name} is immune to ${type}`);
      else if (amount < before) notes.push(`halved: ${t.name} resists ${type}`);
      else if (amount > before) notes.push(`doubled: ${t.name} is vulnerable to ${type}`);
    }
    // Raging (SRD 5.2.1): resistance to Bludgeoning, Piercing and Slashing damage.
    else if (
      t.conditions.includes('Raging') &&
      /^(bludgeoning|piercing|slashing)$/i.test(dmg.type)
    ) {
      amount = Math.floor(amount / 2);
      notes.push(`halved: ${t.name} is Raging`);
    }
    total += amount;
  }
  if (total > 0)
    await applyHp(a.tx, t, -total, {
      crit,
      source: { by: a.attacker.name, with: a.name, type: a.damage[0]?.type ?? '', round: a.round },
    });
  const dealt =
    `${total} ${a.damage.length === 1 ? (a.damage[0]?.type ?? '').toLowerCase() : ''} damage`
      .replace(/\s+/g, ' ')
      .replace(/^(\d+) damage$/, '$1 damage');
  return notes.length ? `${dealt} (rolled ${rolled}, ${notes.join('; ')})` : dealt;
}

/**
 * Roll the damage of the attacker's oldest held hit (owner request 2026-12-01): its player
 * (any time, so a reaction's hit works too) or the DM. Applies it like a resolved hit.
 */
export async function rollHeldDamage(args: {
  tx: Queryable;
  campaignId: string;
  combat: CanonicalCombat;
  encounterId: string;
  profileId: string;
  manage: boolean;
  combatantId: string;
}): Promise<{ rolls: RollEntry[] } | Rejection> {
  const { tx, combat, encounterId, profileId, manage } = args;
  const find = (id: string) => combat.combatants.find((x) => x.id === id.toLowerCase());
  const attacker = find(args.combatantId);
  if (!attacker || (!manage && attacker.isHidden))
    return reject('NOT_FOUND', 'That combatant is not in this combat.');
  if (!manage && attacker.pcOwnerProfileId !== profileId)
    return reject('FORBIDDEN', 'You can only roll for your own character.');
  const list = parseHeld(
    (
      await tx.query<{ pending_damage: unknown }>(
        `SELECT pending_damage FROM combatants WHERE id = $1 FOR UPDATE`,
        [attacker.id],
      )
    ).rows[0]?.pending_damage,
  );
  const [h, ...rest] = list;
  if (!h) return reject('VALIDATION_FAILED', 'There is no damage to roll.');
  await tx.query(`UPDATE combatants SET pending_damage = $2::jsonb WHERE id = $1`, [
    attacker.id,
    JSON.stringify(rest),
  ]);
  const t = find(h.targetId);
  if (!t) return { rolls: [] }; // the target left the fight: nothing to hit
  const secret = h.secret;
  const rolls: RollEntry[] = [];
  const roll = async (expression: string, reason: string) => {
    const r = await recordRoll(
      tx,
      args.campaignId,
      profileId,
      expression,
      reason,
      secret ? 'dm_only' : 'public',
    );
    rolls.push(r.entry);
    return r;
  };
  await tx.query(`UPDATE combat_encounters SET last_undo = $2::jsonb WHERE id = $1`, [
    encounterId,
    JSON.stringify([
      {
        id: t.id,
        actorId: t.pcOwnerProfileId ? t.actorId : null,
        hp: t.hpCurrent,
        temp: t.tempHp,
        ds: t.death.successes,
        df: t.death.failures,
      },
    ]),
  ]);
  const dealt = await dealDamage({
    tx,
    roll,
    attacker,
    t,
    name: h.with,
    damage: h.damage,
    crit: h.crit,
    factor: 1,
    round: combat.round,
  });
  const text = `${attacker.name}'s ${h.with} deals ${dealt} to ${t.name}.${status(t)}`;
  await writeLog(tx, encounterId, combat.round, {
    text,
    dmText: `${text}${hpNote(t)}`,
    dmOnly: attacker.isHidden || t.isHidden || h.secret,
    down: takeDown(t),
  });
  return { rolls };
}

/** DM: put back the HP from before the last resolved action. */
export async function undoLast(tx: Queryable, encounterId: string): Promise<Rejection | null> {
  const row = (
    await tx.query<{ last_undo: unknown }>(
      `SELECT last_undo FROM combat_encounters WHERE id = $1`,
      [encounterId],
    )
  ).rows[0];
  const list = Array.isArray(row?.last_undo)
    ? (row.last_undo as {
        id: string;
        actorId: string | null;
        hp: number | null;
        temp: number;
        ds: number;
        df: number;
      }[])
    : null;
  if (!list) return reject('VALIDATION_FAILED', 'There is nothing to undo.');
  for (const u of list) {
    if (u.actorId) {
      await tx.query(
        `UPDATE actors SET hp_current = $2, temp_hp = $3, version = version + 1, updated_at = now() WHERE id = $1`,
        [u.actorId, u.hp ?? 0, u.temp],
      );
    } else {
      await tx.query(`UPDATE combatants SET hp_current = $2, temp_hp = $3 WHERE id = $1`, [
        u.id,
        u.hp,
        u.temp,
      ]);
    }
    await tx.query(
      `UPDATE combatants SET death_successes = $2, death_failures = $3 WHERE id = $1`,
      [u.id, u.ds, u.df],
    );
  }
  await tx.query(`UPDATE combat_encounters SET last_undo = NULL WHERE id = $1`, [encounterId]);
  return null;
}

/** One line of the battle log (combat Phase D). */
/** The "who downed whom" for this target, once (cleared so a later line does not repeat it). */
function takeDown(t: CanonicalCombatant): { by: string; with: string; target: string } | null {
  const d = t.downedBy;
  t.downedBy = undefined;
  return d ? { ...d, target: t.name } : null;
}

export async function writeLog(
  tx: Queryable,
  encounterId: string,
  round: number,
  e: {
    text: string;
    dmText?: string | undefined;
    dmOnly?: boolean | undefined;
    down?: { by: string; with: string; target: string } | null | undefined;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO combat_log (encounter_id, round, text, dm_text, dm_only, down)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      encounterId,
      round,
      e.text.slice(0, 400),
      e.dmText && e.dmText !== e.text ? e.dmText.slice(0, 500) : null,
      !!e.dmOnly,
      e.down ? JSON.stringify(e.down) : null,
    ],
  );
}

/**
 * Roll on the server and record it in the roll log, so it shows as 3D dice, a result card
 * and in the Dice tab (combat resolution, death saves).
 */
export async function recordRoll(
  tx: Queryable,
  campaignId: string,
  profileId: string,
  expression: string,
  reason: string,
  mode: 'public' | 'dm_only',
): Promise<{ entry: RollEntry; total: number; nat: 20 | 1 | null }> {
  const r = rollDice(expression, (sides) => randomInt(1, sides + 1));
  const ins = await tx.query<{ id: string; created_at: Date; display_name: string }>(
    `WITH d AS (
       INSERT INTO dice_rolls (campaign_id, rolled_by_profile_id, expression, dice_terms, modifier_total, total, roll_mode, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, created_at)
     SELECT d.id, d.created_at, p.display_name FROM d, profiles p WHERE p.id = $2`,
    [
      campaignId,
      profileId,
      r.expression,
      JSON.stringify(r.terms),
      r.modifierTotal,
      r.total,
      mode,
      reason.slice(0, 200),
    ],
  );
  const row = ins.rows[0];
  const first = r.terms.find((t) => t.kind === 'dice' && t.sides === 20);
  const kept = first && first.kind === 'dice' ? first.kept.map((i) => first.faces[i]) : [];
  return {
    entry: {
      id: row?.id ?? '',
      rolledBy: { profileId, displayName: row?.display_name ?? 'Someone' },
      expression: r.expression,
      terms: r.terms,
      modifierTotal: r.modifierTotal,
      total: r.total,
      rollMode: mode,
      reason: reason.slice(0, 200),
      createdAt: (row?.created_at ?? new Date()).toISOString(),
    },
    total: r.total,
    nat: kept.includes(20) ? 20 : kept.includes(1) ? 1 : null,
  };
}
