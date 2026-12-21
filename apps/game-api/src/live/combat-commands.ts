import {
  healthBand,
  type CombatActCommand,
  type CombatView,
  type CombatantView,
  type InitiativeThrow,
} from '@vtt/shared';
import { randomInt } from 'node:crypto';
import {
  deriveSheet,
  attacksPerAction,
  monsterAttacksPerAction,
  findMonster,
  monsterForCombatant,
  creatureSpeedFt,
  withHomebrew,
  BONUS_FEATURE_SOURCE,
  rageDamage,
  rageUses,
  secondWindUses,
  type BonusFeature,
  type CharacterBuild,
  type LevelEntry,
} from '@vtt/game-engine';
import {
  CharacterBuildSchema,
  CharacterResources,
  EMPTY_RESOURCES,
  LevelEntrySchema,
  type RollEntry,
} from '@vtt/shared';
import { asEngineHomebrew, loadHomebrew } from '../homebrew/homebrew-routes.js';
import type { Queryable } from '../security/campaign-access.js';
import { can, type CampaignAccess, type Standing } from '../security/capabilities.js';
import { rebalance } from './balance.js';
import { versionMatches, type CommandSpec, type Rejection } from './command-pipeline.js';
import { knockdownRule, markRevived, offhandAttacks, recordDeath } from './deaths.js';
import {
  applyHp,
  isDeadPc,
  loadActors,
  recordRoll,
  resolveAction,
  spendEconomy,
  undoLast,
  writeLog,
  heldDice,
  parseHeld,
  rollHeldDamage,
  type HeldHit,
} from './resolve.js';

/**
 * Combat lite (`combat.act` → `combat.updated`) — MVP-3.
 *
 * The full ("canonical") combat is loaded once and projected per viewer by `projectCombat`,
 * the ONE rule for live fan-out and `GET …/combat`:
 *   managers (DM, co-DM with combat.manage): everything, incl. hidden combatants and notes;
 *   others: no hidden combatants, no notes, exact HP only for their own character (a
 *   healthy/wounded/down band for the rest), token ids only for party-visible tokens.
 * A PC combatant's HP is read from and written to its actor, so sheet and tracker agree.
 */

export type CanonicalCombatant = {
  id: string;
  name: string;
  /** In memory only: an enemy this action just dropped to 0 HP, and by whom (for the banner). */
  downedBy?: { by: string; with: string } | undefined;
  initiative: number | null;
  tokenId: string | null;
  tokenPartyVisible: boolean;
  /** Set when the combatant is a player character: its owner. */
  pcOwnerProfileId: string | null;
  actorId: string | null;
  hpCurrent: number | null;
  hpMax: number | null;
  tempHp: number;
  death: { successes: number; failures: number; lastRoll: number | null };
  /** Times it dropped to 0 HP in this fight (knockdown house rule). */
  knockdowns: number;
  movementUsed: number;
  dashed: boolean;
  economy: {
    actionUsed: boolean;
    attacksLeft: number;
    attacksPerAction: number;
    bonusUsed: boolean;
    reactionUsed: boolean;
    log: { kind: string; note: string }[];
  };
  pcClass: { classId: string | null; level: number } | null;
  rollRequest: { label: string } | null;
  /** Hits whose damage is still to be rolled (oldest first). */
  pendingDamage: HeldHit[];
  /** The SRD stat block (kept when renamed). */
  statBlock: string | null;
  /** Walking speed in feet (player characters: from the sheet). */
  speed: number | null;
  /** The DM's creature: its SRD walking speed in feet (null for characters / unknown). */
  creatureSpeed: number | null;
  conditions: string[];
  /** Rounds left per timed condition. */
  conditionRounds: Record<string, number>;
  isHidden: boolean;
  notes: string;
  createdAt: string;
};
export type CanonicalCombat = {
  id: string;
  round: number;
  activeCombatantId: string | null;
  version: number;
  /** The last resolved action can be undone (DM). */
  canUndo: boolean;
  balance: { target: 'low' | 'moderate' | 'high'; note: string } | null;
  /** The campaign's knockdown house rule. */
  knockdownRule: 'none' | 'exhaustion' | 'rising_dc';
  offhandAttacks: boolean;
  /** The decided outcome the DM chose to play on through. */
  outcomeAck: string | null;
  /** How the fight ended (shown until the DM closes it). */
  aftermath: Aftermath | null;
  /** Rolls a resolved action just made (sent out with the combat). */
  newRolls?: RollEntry[];
  /** The DM's bulk initiative roll, die by die (sent only to those who run the fight). */
  initiativeThrow?: InitiativeThrow;
  /** The battle log, newest first (both texts; projected per viewer). */
  log: {
    id: string;
    round: number;
    text: string;
    dmText: string | null;
    dmOnly: boolean;
    down: { by: string; with: string; target: string } | null;
    at: string;
  }[];
  combatants: CanonicalCombatant[];
};

export const managesCombat = (a: Standing) => can(a, 'combat.manage');

/** Initiative high → low (unset last), then the order they joined. */
const inOrder = (cs: CanonicalCombatant[]) =>
  [...cs].sort(
    (a, b) =>
      (b.initiative ?? -1000) - (a.initiative ?? -1000) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );

export async function loadCombat(
  db: Queryable,
  campaignId: string,
): Promise<CanonicalCombat | null> {
  const e = (
    await db.query<{
      id: string;
      round: number;
      active_combatant_id: string | null;
      version: string;
      can_undo: boolean;
      balance: string | null;
      balance_note: string | null;
      outcome_ack: string | null;
      aftermath: string | null;
    }>(
      `SELECT id, round, active_combatant_id, version::text, last_undo IS NOT NULL AS can_undo,
              balance, balance_note, outcome_ack, aftermath
         FROM combat_encounters WHERE campaign_id = $1`,
      [campaignId],
    )
  ).rows[0];
  if (!e) return null;
  const rows = await db.query<{
    id: string;
    name: string;
    initiative: number | null;
    token_id: string | null;
    token_party: boolean | null;
    actor_id: string | null;
    pc_owner: string | null;
    c_hp_current: number | null;
    c_hp_max: number | null;
    a_hp_current: number | null;
    a_hp_max: number | null;
    c_temp: number;
    death_successes: number;
    death_failures: number;
    death_last_roll: number | null;
    movement_used: number;
    knockdowns: number;
    dashed: boolean;
    action_used: boolean;
    attacks_left: number;
    bonus_used: boolean;
    reaction_used: boolean;
    a_level: number | null;
    a_class: string | null;
    turn_log: { kind: string; note: string }[] | null;
    roll_request: { label: string } | null;
    pending_damage: unknown;
    stat_block: string | null;
    a_speed: string | null;
    a_temp: number | null;
    conditions: string[];
    condition_rounds: Record<string, number>;
    is_hidden: boolean;
    notes: string;
    created_at: Date;
  }>(
    `SELECT c.id, c.name, c.initiative, c.token_id,
            (t.visibility = 'party' AND l.default_visibility = 'party') AS token_party,
            c.actor_id, CASE WHEN a.kind = 'pc' THEN a.owner_profile_id END AS pc_owner,
            c.hp_current AS c_hp_current, c.hp_max AS c_hp_max,
            a.hp_current AS a_hp_current, a.hp_max AS a_hp_max,
            c.temp_hp AS c_temp, a.temp_hp AS a_temp,
            c.death_successes, c.death_failures, c.death_last_roll,
            c.movement_used, c.knockdowns, c.dashed, a.speed->>'walk' AS a_speed,
            c.action_used, c.attacks_left, c.bonus_used, c.reaction_used, c.turn_log, c.roll_request, c.pending_damage, c.stat_block,
            a.level AS a_level, a.sheet_data->'build'->>'classId' AS a_class,
            c.conditions, c.condition_rounds, c.is_hidden, c.notes, c.created_at
       FROM combatants c
       LEFT JOIN tokens t ON t.id = c.token_id
       LEFT JOIN scene_layers l ON l.id = t.layer_id
       LEFT JOIN actors a ON a.id = c.actor_id AND a.campaign_id = c.campaign_id
      WHERE c.encounter_id = $1`,
    [e.id],
  );
  // Monsters without HP (pulled from the map before they got SRD numbers) are filled in from
  // their stat block, so their HP shows and damage lands (owner report 2026-11-18).
  for (const r of rows.rows) {
    if (r.actor_id !== null || r.c_hp_max !== null) continue;
    const m = monsterForCombatant(r.stat_block ?? r.name);
    if (!m) continue;
    await db.query(
      `UPDATE combatants SET hp_max = $2, hp_current = $2, stat_block = COALESCE(stat_block, $3)
        WHERE id = $1 AND hp_max IS NULL`,
      [r.id, m.hp, m.name],
    );
    r.c_hp_max = m.hp;
    r.c_hp_current = m.hp;
    r.stat_block = r.stat_block ?? m.name;
  }
  const combatants = rows.rows.map((r): CanonicalCombatant => {
    const pc = r.pc_owner !== null;
    return {
      id: r.id,
      name: r.name,
      initiative: r.initiative,
      tokenId: r.token_id,
      tokenPartyVisible: r.token_party === true,
      pcOwnerProfileId: r.pc_owner,
      actorId: r.actor_id,
      hpCurrent: pc ? r.a_hp_current : r.c_hp_current,
      hpMax: pc ? r.a_hp_max : r.c_hp_max,
      tempHp: (pc ? r.a_temp : r.c_temp) ?? 0,
      death: {
        successes: r.death_successes,
        failures: r.death_failures,
        lastRoll: r.death_last_roll,
      },
      knockdowns: r.knockdowns,
      movementUsed: r.movement_used,
      dashed: r.dashed,
      economy: {
        actionUsed: r.action_used,
        attacksLeft: r.attacks_left,
        attacksPerAction: pc
          ? attacksPerAction(r.a_class, r.a_level ?? 1)
          : (() => {
              const m = monsterForCombatant(r.stat_block ?? r.name);
              return m ? monsterAttacksPerAction(m) : 1;
            })(),
        bonusUsed: r.bonus_used,
        reactionUsed: r.reaction_used,
        log: Array.isArray(r.turn_log) ? r.turn_log : [],
      },
      pcClass: pc ? { classId: r.a_class, level: r.a_level ?? 1 } : null,
      rollRequest: r.roll_request,
      pendingDamage: parseHeld(r.pending_damage),
      statBlock: r.stat_block,
      speed: pc ? Number(r.a_speed) || 30 : null,
      creatureSpeed: pc ? null : creatureSpeedFt(monsterForCombatant(r.stat_block ?? r.name)),
      conditions: r.conditions,
      conditionRounds: r.condition_rounds ?? {},
      isHidden: r.is_hidden,
      notes: r.notes,
      createdAt: r.created_at.toISOString(),
    };
  });
  const log = await db.query<{
    id: string;
    round: number;
    text: string;
    dm_text: string | null;
    dm_only: boolean;
    down: { by?: unknown; with?: unknown; target?: unknown } | null;
    created_at: Date;
  }>(
    `SELECT id, round, text, dm_text, dm_only, down, created_at FROM combat_log
      WHERE encounter_id = $1 ORDER BY created_at DESC, id DESC LIMIT 60`,
    [e.id],
  );
  return {
    log: log.rows.map((r) => ({
      id: r.id,
      round: r.round,
      text: r.text,
      dmText: r.dm_text,
      dmOnly: r.dm_only,
      down:
        r.down && typeof r.down.by === 'string' && typeof r.down.target === 'string'
          ? {
              by: r.down.by,
              with: typeof r.down.with === 'string' ? r.down.with : '',
              target: r.down.target,
            }
          : null,
      at: r.created_at.toISOString(),
    })),
    id: e.id,
    round: e.round,
    activeCombatantId: e.active_combatant_id,
    version: Number(e.version),
    canUndo: e.can_undo,
    balance:
      e.balance === 'low' || e.balance === 'moderate' || e.balance === 'high'
        ? { target: e.balance, note: e.balance_note ?? '' }
        : null,
    combatants: inOrder(combatants),
    knockdownRule: await knockdownRule(db, campaignId),
    offhandAttacks: await offhandAttacks(db, campaignId),
    outcomeAck: e.outcome_ack,
    aftermath: (AFTERMATHS as readonly string[]).includes(e.aftermath ?? '')
      ? (e.aftermath as Aftermath)
      : null,
  };
}

/** How a fight ended (shown to everyone until the DM closes it). */
const AFTERMATHS = [
  'victory',
  'captured',
  'robbed',
  'tpk',
  'enemies_fled',
  'surrendered',
  'peace',
  'heroes_fled',
  'ended',
] as const;
type Aftermath = (typeof AFTERMATHS)[number];

/**
 * Is the fight decided? 'fallen': every hero is at 0 HP (dying, stable or dead), so none can
 * act. 'victory': every creature the DM runs that has HP is at 0 (or there are none left).
 * A fight with no heroes, or no tracked enemies, is never decided.
 */
export function fightOutcome(c: CanonicalCombat): 'none' | 'victory' | 'fallen' {
  const heroes = c.combatants.filter((x) => x.pcOwnerProfileId);
  const foes = c.combatants.filter((x) => !x.pcOwnerProfileId && x.hpMax !== null);
  if (heroes.length > 0 && heroes.every((x) => x.hpCurrent === 0)) return 'fallen';
  if (heroes.length > 0 && foes.length > 0 && foes.every((x) => x.hpCurrent === 0)) {
    return 'victory';
  }
  return 'none';
}

export function projectCombat(
  c: CanonicalCombat,
  viewer: Standing & { profileId: string },
): CombatView {
  const manage = managesCombat(viewer);
  const visible = c.combatants.filter((x) => manage || !x.isHidden);
  const view = visible.map((x): CombatantView => {
    const mine = x.pcOwnerProfileId !== null && x.pcOwnerProfileId === viewer.profileId;
    const tracked = x.hpCurrent !== null && x.hpMax !== null;
    const exact = tracked && (manage || mine);
    return {
      id: x.id,
      name: x.name,
      initiative: x.initiative,
      tokenId: manage || x.tokenPartyVisible ? x.tokenId : null,
      isMine: mine,
      hp: exact ? { current: x.hpCurrent ?? 0, max: x.hpMax ?? 1, temp: x.tempHp } : null,
      health: tracked && !exact ? healthBand(x.hpCurrent ?? 0, x.hpMax ?? 1) : null,
      conditions: x.conditions,
      economy: x.economy,
      pc: x.pcClass && (manage || mine) ? x.pcClass : null,
      rollRequest: manage || mine ? x.rollRequest : null,
      // Everyone at the table sees a hit waiting for its damage dice (owner request
      // 2026-12-01: "for trust issues"), except the DM's secret rolls and hidden targets.
      pendingDamage: x.pendingDamage.flatMap((h) => {
        const t = c.combatants.find((y) => y.id === h.targetId);
        if (!manage && (h.secret || !t || t.isHidden)) return [];
        return [{ target: t?.name ?? 'someone', with: h.with, dice: heldDice(h), crit: h.crit }];
      }),
      statBlock: manage ? x.statBlock : null,
      movement:
        x.pcOwnerProfileId && x.speed !== null
          ? { usedFt: x.movementUsed, speedFt: x.speed, dashed: x.dashed }
          : null,
      deathSaves:
        x.pcOwnerProfileId && x.hpCurrent === 0
          ? {
              successes: x.death.successes,
              failures: x.death.failures,
              lastRoll: x.death.lastRoll,
              dc: deathSaveDc(c.knockdownRule, x.knockdowns),
            }
          : null,
      conditionRounds: x.conditionRounds,
      ...(manage
        ? {
            isHidden: x.isHidden,
            notes: x.notes,
            creatureMovement:
              x.creatureSpeed !== null
                ? { usedFt: x.movementUsed, speedFt: x.creatureSpeed, dashed: x.dashed }
                : null,
          }
        : {}),
    };
  });
  return {
    round: c.round,
    // A hidden creature's turn: players keep seeing the last visible one as active, so the
    // turn strip does not give the hidden creature away.
    activeCombatantId: (() => {
      if (!c.activeCombatantId) return null;
      const i = c.combatants.findIndex((x) => x.id === c.activeCombatantId);
      for (let k = i; k >= 0; k--) {
        const x = c.combatants[k];
        if (x && visible.some((v) => v.id === x.id)) return x.id;
      }
      return null;
    })(),
    version: c.version,
    canManage: manage,
    canUndo: manage && c.canUndo,
    balance: manage ? c.balance : null,
    knockdownRule: c.knockdownRule,
    offhandAttacks: c.offhandAttacks,
    ...(() => {
      const outcome = fightOutcome(c);
      return {
        outcome,
        outcomeOpen: outcome !== 'none' && !c.aftermath && c.outcomeAck !== outcome,
        aftermath: c.aftermath,
        victoryXp:
          manage && outcome === 'victory'
            ? c.combatants
                .filter((x) => !x.pcOwnerProfileId && x.hpCurrent === 0)
                .reduce((n, x) => n + (monsterForCombatant(x.statBlock ?? x.name)?.xp ?? 0), 0)
            : null,
      };
    })(),
    log: c.log
      .filter((l) => manage || !l.dmOnly)
      .slice(0, 40)
      .map((l) => ({
        id: l.id,
        round: l.round,
        text: manage ? (l.dmText ?? l.text) : l.text,
        down: l.down,
        at: l.at,
      })),
    combatants: view,
  };
}

/**
 * Pass the turn to the next (or previous) creature: skips the dead and the stable, logs it,
 * gives the new creature its full movement and actions, and counts down its timed conditions.
 */
async function advanceTurn(
  tx: Queryable,
  enc: { id: string; round: number },
  combat: CanonicalCombat,
  direction: 'next' | 'prev',
): Promise<void> {
  const order = combat.combatants;
  const active = combat.activeCombatantId
    ? order.find((c) => c.id === combat.activeCombatantId)
    : undefined;
  let i = active ? order.findIndex((c) => c.id === active.id) : -1;
  let round = enc.round;
  if (direction === 'next') {
    i += 1;
    if (i >= order.length) {
      i = 0;
      round += 1;
    } else if (!active) {
      i = 0;
    }
  } else {
    i -= 1;
    if (i < 0) {
      i = order.length - 1;
      round = Math.max(1, round - 1);
    }
  }
  // Skipped: a monster at 0 HP (dead), and a character who is dead or stable (unconscious,
  // no death saves left to roll). A dying character still gets turns to roll death saves.
  const dead = (c: CanonicalCombatant | undefined) =>
    !!c &&
    c.hpMax !== null &&
    c.hpCurrent === 0 &&
    (!c.pcOwnerProfileId || c.death.failures >= 3 || c.death.successes >= 3);
  for (let k = 0; k < order.length && dead(order[i]); k++) {
    if (direction === 'next') {
      i += 1;
      if (i >= order.length) {
        i = 0;
        round += 1;
      }
    } else {
      i -= 1;
      if (i < 0) {
        i = order.length - 1;
        round = Math.max(1, round - 1);
      }
    }
  }
  await tx.query(
    `UPDATE combat_encounters SET active_combatant_id = $2, round = $3 WHERE id = $1`,
    [enc.id, order[i]?.id ?? null, round],
  );
  if (order[i]) {
    await writeLog(tx, enc.id, round, {
      text: `${round !== enc.round ? `Round ${round}. ` : ''}${order[i]?.name}'s turn.`,
      dmOnly: !!order[i]?.isHidden,
    });
  }
  // A new turn: full movement again.
  if (order[i]) {
    await tx.query(
      `UPDATE combatants SET movement_used = 0, dashed = false, action_used = false, attacks_left = 0,
              bonus_used = false, reaction_used = false, turn_log = '[]'::jsonb,
              pending_damage = '[]'::jsonb WHERE id = $1`,
      [order[i]?.id],
    );
  }
  const starting = order[i];
  if (direction === 'next' && starting && Object.keys(starting.conditionRounds).length) {
    const rounds: Record<string, number> = {};
    const ended = new Set<string>();
    for (const [name, n] of Object.entries(starting.conditionRounds)) {
      if (n - 1 >= 1) rounds[name] = n - 1;
      else ended.add(name.toLowerCase());
    }
    const conditions = starting.conditions.filter((c) => !ended.has(c.toLowerCase()));
    await tx.query(`UPDATE combatants SET conditions = $2, condition_rounds = $3 WHERE id = $1`, [
      starting.id,
      JSON.stringify(conditions),
      JSON.stringify(rounds),
    ]);
  }
}

/** The death save DC: 10, or 5 more per extra knockdown this fight (rising-DC house rule). */
export function deathSaveDc(rule: CanonicalCombat['knockdownRule'], knockdowns: number): number {
  return rule === 'rising_dc' ? 10 + 5 * Math.max(0, knockdowns - 1) : 10;
}

const reject = (code: Rejection['reject'], message: string): Rejection => ({
  reject: code,
  message,
});
const NOT_FOUND = reject('NOT_FOUND', 'That combatant is not in this combat.');
const DM_ONLY = reject('FORBIDDEN', 'Only the DM can do that in combat.');

async function bump(tx: Queryable, id: string, set = '') {
  await tx.query(
    `UPDATE combat_encounters SET ${set ? `${set}, ` : ''}version = version + 1 WHERE id = $1`,
    [id],
  );
}

export const combatAct: CommandSpec<CombatActCommand, CanonicalCombat | null> = {
  type: 'combat.act',
  eventType: 'combat.updated',
  allowed: (a) => a.role !== 'spectator',
  denied: {
    message: 'Spectators cannot change the combat.',
    targetType: 'campaign',
    targetId: (cmd) => cmd.campaignId,
  },
  async execute({ tx, cmd, access, state }) {
    const r = await act(tx, cmd, access, state.activeSceneId);
    if ('reject' in r) return r;
    const after = await loadCombat(tx, cmd.campaignId);
    return {
      event: { sceneId: null, audience: 'custom', payload: { action: cmd.payload.action } },
      data: after
        ? {
            ...after,
            newRolls: r.rolls ?? [],
            ...(r.initiativeThrow ? { initiativeThrow: r.initiativeThrow } : {}),
          }
        : null,
      ...(after ? { resourceVersion: after.version } : {}),
    };
  },
};

async function act(
  tx: Queryable,
  cmd: CombatActCommand,
  access: CampaignAccess,
  activeSceneId: string | null,
): Promise<{ ok: true; rolls?: RollEntry[]; initiativeThrow?: InitiativeThrow } | Rejection> {
  const p = cmd.payload;
  const campaignId = cmd.campaignId;
  const manage = managesCombat(access);
  const enc = (
    await tx.query<{
      id: string;
      round: number;
      active_combatant_id: string | null;
      version: string;
    }>(
      `SELECT id, round, active_combatant_id, version::text FROM combat_encounters
        WHERE campaign_id = $1 FOR UPDATE`,
      [campaignId],
    )
  ).rows[0];

  if (p.action === 'start') {
    if (!manage) return DM_ONLY;
    if (enc) return reject('VALIDATION_FAILED', 'A combat is already running.');
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO combat_encounters (campaign_id) VALUES ($1) RETURNING id`,
        [campaignId],
      )
    ).rows[0]?.id;
    if (p.addSceneTokens && activeSceneId) {
      // Every token on the scene in play; ones players cannot see join hidden. Creatures
      // defeated in an earlier fight stay where they fell.
      await tx.query(
        `INSERT INTO combatants (encounter_id, campaign_id, token_id, actor_id, name, is_hidden)
         SELECT $1, t.campaign_id, t.id, t.actor_id,
                left(COALESCE(NULLIF(t.label, ''), a.name, 'Token'), 120),
                NOT (t.visibility = 'party' AND l.default_visibility = 'party')
           FROM tokens t
           JOIN scene_layers l ON l.id = t.layer_id
           LEFT JOIN actors a ON a.id = t.actor_id
          WHERE t.campaign_id = $2 AND t.scene_id = $3
            AND NOT COALESCE((t.render_settings->>'down')::boolean, false)
          ORDER BY t.created_at, t.id`,
        [id, campaignId, activeSceneId],
      );
      // Duplicate monsters get letters, like "Goblin A", "Goblin B" (not player characters).
      await tx.query(
        `UPDATE combatants c SET name = left(c.name, 117) || ' ' || chr((64 + d.rn)::int)
           FROM (SELECT id, row_number() OVER (PARTITION BY name ORDER BY created_at, id) AS rn,
                        count(*) OVER (PARTITION BY name) AS n
                   FROM combatants WHERE encounter_id = $1 AND actor_id IS NULL) d
          WHERE c.id = d.id AND d.n > 1 AND d.rn <= 26`,
        [id],
      );
      // Monsters from the map: their SRD stat block and HP.
      const joined = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM combatants WHERE encounter_id = $1 AND actor_id IS NULL`,
        [id],
      );
      for (const j of joined.rows) {
        const m = monsterForCombatant(j.name);
        if (!m) continue;
        await tx.query(
          `UPDATE combatants SET stat_block = $2,
                  hp_max = COALESCE(hp_max, $3), hp_current = COALESCE(hp_current, $3)
            WHERE id = $1`,
          [j.id, m.name, m.hp],
        );
      }
    }
    return { ok: true };
  }

  if (!enc) return reject('VALIDATION_FAILED', 'No combat is running.');
  const combat = await loadCombat(tx, campaignId);
  if (!combat) return reject('VALIDATION_FAILED', 'No combat is running.');
  const find = (id: string) => combat.combatants.find((x) => x.id === id.toLowerCase());
  const mine = (x: CanonicalCombatant) => x.pcOwnerProfileId === access.profileId;

  let newRolls: RollEntry[] = [];
  const initiativeThrow: InitiativeThrow = [];
  switch (p.action) {
    case 'resolve': {
      const r = await resolveAction({
        tx,
        campaignId,
        combat,
        encounterId: enc.id,
        profileId: access.profileId,
        manage,
        p,
      });
      if ('reject' in r) return r;
      newRolls = r.rolls;
      break;
    }
    case 'standard': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage && !(mine(x) && combat.activeCombatantId === x.id)) {
        return reject('FORBIDDEN', 'You can do that on your turn.');
      }
      const no = await spendEconomy(tx, x, 'action', p.kind);
      if (no) return no;
      // Dodging / Disengaged last until the start of its next turn (the round counter drops
      // the condition then).
      await writeLog(tx, enc.id, enc.round, {
        text: `${x.name} takes the ${p.kind === 'dodge' ? 'Dodge' : p.kind === 'disengage' ? 'Disengage' : 'Help'} action.`,
        dmOnly: x.isHidden,
      });
      const mark = p.kind === 'dodge' ? 'Dodging' : p.kind === 'disengage' ? 'Disengaged' : null;
      if (mark && !x.conditions.includes(mark)) {
        await tx.query(
          `UPDATE combatants SET conditions = conditions || $2::jsonb,
                  condition_rounds = condition_rounds || $3::jsonb WHERE id = $1`,
          [x.id, JSON.stringify([mark]), JSON.stringify({ [mark]: 1 })],
        );
      }
      break;
    }
    case 'balance': {
      if (!manage) return DM_ONLY;
      await tx.query(`UPDATE combat_encounters SET balance = $2 WHERE id = $1`, [
        enc.id,
        p.target === 'off' ? null : p.target,
      ]);
      await rebalance(tx, campaignId, enc.id, p.target === 'off');
      break;
    }
    case 'undo': {
      if (!manage) return DM_ONLY;
      const no = await undoLast(tx, enc.id);
      if (no) return no;
      await writeLog(tx, enc.id, enc.round, {
        text: 'The DM undid the last action.',
        dmOnly: true,
      });
      break;
    }
    case 'add': {
      if (!manage) return DM_ONLY;
      // Once a fight is on (someone has had a turn), nothing joins without the DM confirming
      // it first. While it is still being set up, adding needs no confirmation (2026-11-30).
      const started = enc.active_combatant_id !== null || enc.round > 1;
      if (started && !p.confirmed) {
        return reject(
          'VALIDATION_FAILED',
          `The fight has started: confirm adding ${p.name} first.`,
        );
      }
      let actorId: string | null = null;
      if (p.tokenId) {
        const t = (
          await tx.query<{ actor_id: string | null }>(
            `SELECT actor_id FROM tokens WHERE id = $1 AND campaign_id = $2`,
            [p.tokenId, campaignId],
          )
        ).rows[0];
        if (!t) return reject('NOT_FOUND', 'That token was not found.');
        actorId = t.actor_id;
        // Back in a fight: no longer lying defeated.
        await tx.query(
          `UPDATE tokens SET render_settings = render_settings - 'down' WHERE id = $1`,
          [p.tokenId],
        );
      }
      // A second "Goblin" becomes "Goblin B" (and the first one "Goblin A").
      let name = p.name;
      if (!actorId) {
        const base = p.name.replace(/ [A-Z]$/, '');
        const same = combat.combatants.filter(
          (x) =>
            !x.pcOwnerProfileId &&
            (x.name === base ||
              (/^ [A-Z]$/.test(x.name.slice(base.length)) && x.name.startsWith(base))),
        );
        if (same.length > 0 && same.length < 26) {
          const plain = same.find((x) => x.name === base);
          if (plain) {
            await tx.query(`UPDATE combatants SET name = $2 WHERE id = $1`, [
              plain.id,
              `${base.slice(0, 117)} A`,
            ]);
          }
          const used = new Set(same.map((x) => (x.name === base ? 'A' : x.name.slice(-1))));
          const letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(l)) ?? 'Z';
          name = `${base.slice(0, 117)} ${letter}`;
        }
      }
      const stat = actorId
        ? null
        : ((p.statBlock ? findMonster(p.statBlock)?.name : null) ??
          monsterForCombatant(p.name)?.name ??
          null);
      await tx.query(
        `INSERT INTO combatants (encounter_id, campaign_id, token_id, actor_id, name, initiative, hp_current, hp_max, is_hidden, stat_block)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9)`,
        [enc.id, campaignId, p.tokenId, actorId, name, p.initiative, p.hpMax, p.isHidden, stat],
      );
      break;
    }
    case 'update': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      const keys = Object.keys(p).filter((k) => k !== 'action' && k !== 'combatantId');
      if (!manage && !(mine(x) && keys.every((k) => k === 'initiative'))) {
        return reject('FORBIDDEN', 'You can only set your own character’s initiative.');
      }
      const sets: string[] = [];
      const vals: unknown[] = [x.id];
      const put = (col: string, v: unknown) => {
        vals.push(v);
        sets.push(`${col} = $${vals.length}`);
      };
      if (p.name !== undefined) put('name', p.name);
      if (p.initiative !== undefined) put('initiative', p.initiative);
      if (p.conditions !== undefined) put('conditions', JSON.stringify(p.conditions));
      if (p.conditions !== undefined || p.conditionRounds !== undefined) {
        const names = new Set((p.conditions ?? x.conditions).map((n) => n.toLowerCase()));
        const rounds = Object.fromEntries(
          Object.entries(p.conditionRounds ?? x.conditionRounds).filter(([n]) =>
            names.has(n.toLowerCase()),
          ),
        );
        put('condition_rounds', JSON.stringify(rounds));
      }
      if (p.isHidden !== undefined) put('is_hidden', p.isHidden);
      if (p.notes !== undefined) put('notes', p.notes);
      if (p.tokenId !== undefined) {
        const t = (
          await tx.query(`SELECT 1 FROM tokens WHERE id = $1 AND campaign_id = $2`, [
            p.tokenId,
            campaignId,
          ])
        ).rows[0];
        if (!t) return reject('NOT_FOUND', 'That token was not found.');
        put('token_id', p.tokenId);
      }
      // A max HP set by hand is the new base for auto-balance.
      if (p.hpMax !== undefined) put('hp_base', null);
      if (p.hpMax !== undefined) {
        if (x.pcOwnerProfileId) {
          return reject('VALIDATION_FAILED', 'A player character’s max HP is set on their sheet.');
        }
        put('hp_max', p.hpMax);
        vals.push(p.hpMax);
        sets.push(`hp_current = LEAST(COALESCE(hp_current, $${vals.length}), $${vals.length})`);
      }
      if (sets.length)
        await tx.query(`UPDATE combatants SET ${sets.join(', ')} WHERE id = $1`, vals);
      break;
    }
    case 'hp': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage && !mine(x)) return reject('FORBIDDEN', 'You can only change your own HP.');
      if (x.hpMax === null) return reject('VALIDATION_FAILED', 'Set a max HP for them first.');
      if (p.delta > 0 && isDeadPc(x)) {
        return reject('VALIDATION_FAILED', `${x.name} has died: use Revive to bring them back.`);
      }
      await applyHp(tx, x, p.delta);
      break;
    }
    case 'spend': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage) {
        if (!mine(x)) return reject('FORBIDDEN', 'You can only use your own actions.');
        if (p.kind !== 'reaction' && combat.activeCombatantId !== x.id) {
          return reject('FORBIDDEN', 'You can use actions on your turn (reactions any time).');
        }
      }
      const no = await spendEconomy(tx, x, p.kind, p.note);
      if (no) return no;
      break;
    }
    case 'requestRoll': {
      if (!manage) return DM_ONLY;
      const x = find(p.combatantId);
      if (!x?.pcOwnerProfileId)
        return reject('VALIDATION_FAILED', 'Only a player character can be asked to roll.');
      await tx.query(
        `UPDATE combatants SET free_rolls = free_rolls + 1, roll_request = $2::jsonb WHERE id = $1`,
        [x.id, JSON.stringify({ label: p.label })],
      );
      break;
    }
    case 'restore': {
      if (!manage) return DM_ONLY;
      const x = find(p.combatantId);
      if (!x) return NOT_FOUND;
      const col = { action: 'action_used', bonus: 'bonus_used', reaction: 'reaction_used' }[p.kind];
      await tx.query(
        `UPDATE combatants SET ${col} = false${p.kind === 'action' ? ', attacks_left = 0' : ''} WHERE id = $1`,
        [x.id],
      );
      break;
    }
    case 'dash': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage && !(mine(x) && combat.activeCombatantId === x.id)) {
        return reject('FORBIDDEN', 'You can Dash on your own turn.');
      }
      // Dash is an action (SRD); Cunning Action's bonus-action Dash goes through 'feature'.
      const no = await spendEconomy(tx, x, 'action', 'Dash');
      if (no) return no;
      await tx.query(`UPDATE combatants SET dashed = true WHERE id = $1`, [x.id]);
      await writeLog(tx, enc.id, enc.round, { text: `${x.name} dashes.`, dmOnly: x.isHidden });
      break;
    }
    case 'feature': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage && !(mine(x) && combat.activeCombatantId === x.id)) {
        return reject('FORBIDDEN', 'You can do that on your turn.');
      }
      const r = await useBonusFeature(tx, campaignId, enc, x, p.feature, access.profileId);
      if ('reject' in r) return r;
      newRolls = r.rolls;
      break;
    }
    case 'damage': {
      const r = await rollHeldDamage({
        tx,
        campaignId,
        combat,
        encounterId: enc.id,
        profileId: access.profileId,
        manage,
        combatantId: p.combatantId,
      });
      if ('reject' in r) return r;
      newRolls = r.rolls;
      break;
    }
    case 'deathSave': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage && !mine(x))
        return reject('FORBIDDEN', 'You can only roll your own death saves.');
      if (!x.pcOwnerProfileId || x.hpCurrent !== 0) {
        return reject('VALIDATION_FAILED', 'Only a character at 0 HP makes death saves.');
      }
      if (x.death.successes >= 3 || x.death.failures >= 3) {
        return reject('VALIDATION_FAILED', 'The death saves are already decided.');
      }
      // SRD 5.2.1: 10+ succeeds; 20 regains 1 HP; 1 counts as two failures. A real roll, so
      // everyone sees the dice and the result.
      const rolled = await recordRoll(
        tx,
        campaignId,
        access.profileId,
        '1d20',
        `${x.name}: Death saving throw`,
        'public',
      );
      newRolls = [rolled.entry];
      const d20 = rolled.total;
      const dc = deathSaveDc(combat.knockdownRule, x.knockdowns);
      const ok = d20 >= dc && d20 < 20;
      const s = x.death.successes + (ok ? 1 : 0);
      const f = x.death.failures + (d20 === 20 ? 0 : d20 === 1 ? 2 : ok ? 0 : 1);
      await writeLog(tx, enc.id, enc.round, {
        text:
          d20 === 20
            ? `${x.name} rolls a natural 20 on a death save and is back up with 1 HP!`
            : `${x.name} ${ok ? 'succeeds on' : d20 === 1 ? 'rolls a natural 1 on' : 'fails'} a death save (${d20}${dc !== 10 ? ` vs DC ${dc}` : ''}).${
                f >= 3 ? ` ${x.name} has died.` : s >= 3 ? ` ${x.name} is stable.` : ''
              }`,
      });
      if (d20 === 20 && x.actorId) {
        await tx.query(
          `UPDATE actors SET hp_current = 1, version = version + 1, updated_at = now() WHERE id = $1`,
          [x.actorId],
        );
        await tx.query(
          `UPDATE combatants SET death_successes = 0, death_failures = 0, death_last_roll = 20 WHERE id = $1`,
          [x.id],
        );
      } else {
        await tx.query(
          `UPDATE combatants
              SET death_successes = LEAST(3, death_successes + $2),
                  death_failures = LEAST(3, death_failures + $3), death_last_roll = $4
            WHERE id = $1`,
          [x.id, ok ? 1 : 0, d20 === 1 ? 2 : ok ? 0 : 1, d20],
        );
        if (f >= 3) await recordDeath(tx, x.id, 'saves', d20 === 1 ? 1 : 0);
        // Stable or dead: nothing more to do this turn, so the turn passes on (SRD).
        if ((s >= 3 || f >= 3) && combat.activeCombatantId === x.id) {
          x.death = { successes: Math.min(3, s), failures: Math.min(3, f), lastRoll: d20 };
          await advanceTurn(tx, enc, combat, 'next');
        }
      }
      break;
    }
    case 'revive': {
      if (!manage) return DM_ONLY;
      const x = find(p.combatantId);
      if (!x?.pcOwnerProfileId || !x.actorId) return NOT_FOUND;
      if (x.hpCurrent !== 0) return reject('VALIDATION_FAILED', `${x.name} is not at 0 HP.`);
      const wasDead = x.death.failures >= 3;
      const how = p.how?.trim() || (wasDead ? 'a miracle' : '');
      await tx.query(
        `UPDATE actors SET hp_current = 1, version = version + 1, updated_at = now() WHERE id = $1`,
        [x.actorId],
      );
      await tx.query(
        `UPDATE combatants SET death_successes = 0, death_failures = 0, death_last_roll = NULL,
                conditions = (SELECT COALESCE(jsonb_agg(v), '[]'::jsonb)
                                FROM jsonb_array_elements(conditions) v
                               WHERE lower(v #>> '{}') <> 'unconscious')
          WHERE id = $1`,
        [x.id],
      );
      if (wasDead) await markRevived(tx, x.actorId, how);
      // A hero back up: if the party falls again, the DM decides again.
      await tx.query(`UPDATE combat_encounters SET outcome_ack = NULL WHERE id = $1`, [enc.id]);
      await writeLog(tx, enc.id, enc.round, {
        text: wasDead
          ? `${x.name} returns from death (${how}) with 1 HP!`
          : `The DM revives ${x.name} with 1 HP.`,
      });
      break;
    }
    case 'outcome': {
      if (!manage) return DM_ONLY;
      if (combat.aftermath) return reject('VALIDATION_FAILED', 'This fight is already over.');
      // Endings the DM may choose at any time, with nobody down.
      const anyTime: Record<string, string> = {
        enemies_fled: 'The enemies flee! The fight is over.',
        surrendered: 'The enemies surrender. The fight is over.',
        peace: 'Weapons are lowered: peace is made.',
        heroes_fled: 'The heroes escape! The fight is over.',
        ended: 'The fight is over.',
      };
      const said = anyTime[p.choice];
      if (said) {
        await tx.query(
          `UPDATE combat_encounters SET aftermath = $2, active_combatant_id = NULL WHERE id = $1`,
          [enc.id, p.choice],
        );
        await writeLog(tx, enc.id, enc.round, { text: said });
        break;
      }
      const outcome = fightOutcome(combat);
      if (outcome === 'none') return reject('VALIDATION_FAILED', 'The fight is not decided yet.');
      const fallen = ['rescue', 'divine', 'captured', 'robbed', 'tpk'];
      if (fallen.includes(p.choice) && outcome !== 'fallen') {
        return reject('VALIDATION_FAILED', 'That choice is for when all the heroes have fallen.');
      }
      if (p.choice === 'victory' && outcome !== 'victory') {
        return reject('VALIDATION_FAILED', 'The enemies are not all down.');
      }
      if (p.choice === 'keep' || p.choice === 'rescue' || p.choice === 'divine') {
        await tx.query(`UPDATE combat_encounters SET outcome_ack = $2 WHERE id = $1`, [
          enc.id,
          outcome,
        ]);
        await writeLog(tx, enc.id, enc.round, {
          text:
            p.choice === 'rescue'
              ? 'Help is on the way!'
              : p.choice === 'divine'
                ? 'The gods are watching…'
                : 'The fight goes on.',
        });
        break;
      }
      if (p.choice === 'captured' || p.choice === 'robbed') {
        // Story time passes: the dying (not the dead) wake up with 1 HP.
        for (const x of combat.combatants) {
          if (!x.pcOwnerProfileId || !x.actorId || x.hpCurrent !== 0 || x.death.failures >= 3)
            continue;
          await tx.query(
            `UPDATE actors SET hp_current = 1, version = version + 1, updated_at = now() WHERE id = $1`,
            [x.actorId],
          );
          await tx.query(
            `UPDATE combatants SET death_successes = 0, death_failures = 0, death_last_roll = NULL WHERE id = $1`,
            [x.id],
          );
        }
      }
      await tx.query(
        `UPDATE combat_encounters SET aftermath = $2, active_combatant_id = NULL WHERE id = $1`,
        [enc.id, p.choice],
      );
      await writeLog(tx, enc.id, enc.round, {
        text:
          p.choice === 'victory'
            ? 'Victory! The fight is won.'
            : p.choice === 'captured'
              ? 'The heroes wake up in chains, prisoners of their enemies.'
              : p.choice === 'robbed'
                ? 'The heroes wake up later, robbed and left for dead.'
                : 'And so the tale ends.',
      });
      break;
    }
    case 'houseRule': {
      if (!manage) return DM_ONLY;
      await tx.query(
        `UPDATE campaigns SET settings = jsonb_set(settings, '{knockdownRule}', to_jsonb($2::text)),
                version = version + 1, updated_at = now()
          WHERE id = $1`,
        [campaignId, p.knockdownRule],
      );
      break;
    }
    case 'offhandRule': {
      if (!manage) return DM_ONLY;
      await tx.query(
        `UPDATE campaigns SET settings = jsonb_set(settings, '{offhandAttacks}', to_jsonb($2::boolean)),
                version = version + 1, updated_at = now()
          WHERE id = $1`,
        [campaignId, p.allowed],
      );
      break;
    }
    case 'tempHp': {
      const x = find(p.combatantId);
      if (!x || (!manage && x.isHidden)) return NOT_FOUND;
      if (!manage && !mine(x)) return reject('FORBIDDEN', 'You can only change your own HP.');
      if (x.pcOwnerProfileId && x.actorId) {
        await tx.query(
          `UPDATE actors SET temp_hp = $2, version = version + 1, updated_at = now() WHERE id = $1`,
          [x.actorId, p.value],
        );
      } else {
        await tx.query(`UPDATE combatants SET temp_hp = $2 WHERE id = $1`, [x.id, p.value]);
      }
      break;
    }
    case 'remove': {
      if (!manage) return DM_ONLY;
      const x = find(p.combatantId);
      if (!x) return NOT_FOUND;
      if (combat.activeCombatantId === x.id) {
        const order = combat.combatants;
        const i = order.findIndex((c) => c.id === x.id);
        const next = order.filter((c) => c.id !== x.id)[i] ?? null;
        await tx.query(`UPDATE combat_encounters SET active_combatant_id = $2 WHERE id = $1`, [
          enc.id,
          next?.id ?? null,
        ]);
      }
      await tx.query(`DELETE FROM combatants WHERE id = $1`, [x.id]);
      break;
    }
    case 'turn': {
      if (cmd.expectedVersion === undefined) {
        return reject('VALIDATION_FAILED', 'Reload the combat and try again.');
      }
      if (!versionMatches(Number(enc.version), cmd.expectedVersion)) {
        return reject('STALE_VERSION', 'The turn already moved on.');
      }
      const active = combat.activeCombatantId ? find(combat.activeCombatantId) : undefined;
      if (!manage && !(p.direction === 'next' && active && mine(active))) {
        return reject(
          'FORBIDDEN',
          'Only the DM, or the player whose turn it is, can end the turn.',
        );
      }
      if (combat.combatants.length === 0)
        return reject('VALIDATION_FAILED', 'Add someone to the combat first.');
      if (combat.aftermath) return reject('VALIDATION_FAILED', 'This fight is over.');
      if (fightOutcome(combat) === 'fallen' && combat.outcomeAck !== 'fallen') {
        return reject(
          'VALIDATION_FAILED',
          'All the heroes have fallen: the DM chooses what happens next.',
        );
      }
      await advanceTurn(tx, enc, combat, p.direction);
      break;
    }
    case 'rollInitiative': {
      // Server-side rolls (owner request 2026-11-18): d20 + each combatant's initiative bonus.
      if (p.scope === 'mine') {
        if (!combat.combatants.some(mine)) {
          return reject('VALIDATION_FAILED', 'Your character is not in this combat.');
        }
      } else if (!manage) {
        return DM_ONLY;
      } else if (p.scope === 'party') {
        return reject('VALIDATION_FAILED', 'Players roll their own initiative.');
      }
      // The DM rolls for monsters only, never for a player's character (owner request
      // 2026-11-30): players always roll their own.
      const targets = combat.combatants.filter((x) =>
        p.scope === 'mine'
          ? mine(x)
          : !x.pcOwnerProfileId &&
            (p.scope === 'all' || p.scope === 'monsters' || x.initiative === null),
      );
      if (targets.length === 0) break;
      if (p.natural !== undefined && p.scope !== 'mine') {
        return reject('VALIDATION_FAILED', 'Only your own initiative can be entered by hand.');
      }
      const bonuses = await initiativeBonuses(tx, campaignId, targets);
      for (const x of targets) {
        const bonus = bonuses.get(x.id) ?? 0;
        let value: number;
        if (p.scope !== 'mine') {
          const d20 = randomInt(1, 21);
          value = d20 + bonus;
          initiativeThrow.push({ combatantId: x.id, name: x.name, d20, bonus, total: value });
        } else if (p.natural !== undefined) {
          // Rolled on the player's own dice (owner request 2026-11-23).
          value = p.natural + bonus;
          await writeLog(tx, enc.id, enc.round, {
            text: `${x.name} rolled ${p.natural} on their own dice: initiative ${value}.`,
          });
        } else {
          // A player's own roll is a real roll: 3D dice and a result card for everyone.
          const expr = bonus ? `1d20${bonus > 0 ? '+' : ''}${bonus}` : '1d20';
          const rolled = await recordRoll(
            tx,
            campaignId,
            access.profileId,
            expr,
            `${x.name}: Initiative`,
            'public',
          );
          newRolls.push(rolled.entry);
          value = rolled.total;
        }
        await tx.query(`UPDATE combatants SET initiative = $2 WHERE id = $1`, [x.id, value]);
      }
      break;
    }
    case 'end': {
      if (!manage) return DM_ONLY;
      // Defeated creatures stay down on the map (playtest 2026-12-20). The token's version is
      // left alone: nothing the DM could be editing changes.
      const fallen = combat.combatants.flatMap((x) =>
        !x.pcOwnerProfileId && x.hpCurrent === 0 && x.tokenId ? [x.tokenId] : [],
      );
      if (fallen.length) {
        await tx.query(
          `UPDATE tokens SET render_settings = render_settings || '{"down": true}'::jsonb
            WHERE campaign_id = $1 AND id = ANY($2::uuid[])`,
          [campaignId, fallen],
        );
      }
      await tx.query(`DELETE FROM combat_encounters WHERE id = $1`, [enc.id]);
      return { ok: true };
    }
  }
  // Anyone joining or leaving re-balances the monsters (when the DM turned it on).
  if (p.action === 'add' || p.action === 'remove') await rebalance(tx, campaignId, enc.id, false);
  // Someone new joins the fight: a decided outcome is open for a new decision.
  if (p.action === 'add') {
    await tx.query(`UPDATE combat_encounters SET outcome_ack = NULL WHERE id = $1`, [enc.id]);
  }
  await bump(tx, enc.id);
  return {
    ok: true,
    rolls: newRolls,
    ...(initiativeThrow.length ? { initiativeThrow } : {}),
  };
}

/**
 * A bonus-action class feature that takes effect (owner request 2026-11-30). Checks the
 * character has it and a use is left, spends the bonus action, then: Second Wind heals
 * 1d10 + level; Rage adds Raging (resistance and Rage Damage apply in attacks); Cunning
 * Action Dashes, Disengages or Hides.
 */
async function useBonusFeature(
  tx: Queryable,
  campaignId: string,
  enc: { id: string; round: number },
  x: CanonicalCombatant,
  feature: BonusFeature,
  profileId: string,
): Promise<{ rolls: RollEntry[] } | Rejection> {
  const source = BONUS_FEATURE_SOURCE[feature];
  const actor =
    x.actorId && x.pcOwnerProfileId
      ? (await loadActors(tx, campaignId, [x.actorId])).get(x.actorId)
      : undefined;
  const d = actor?.d;
  if (!actor || !d) {
    return reject(
      'VALIDATION_FAILED',
      'Build this character in the character builder to use its features.',
    );
  }
  if (!d.features.some((f) => f.name === source)) {
    return reject('VALIDATION_FAILED', `${x.name} does not have ${source}.`);
  }
  // Limited uses live in the character's trackers (made with the SRD count when missing).
  const max =
    feature === 'second-wind'
      ? secondWindUses(d.level)
      : feature === 'rage'
        ? rageUses(d.level)
        : 0;
  let resources: CharacterResources | null = null;
  if (max) {
    const parsed = CharacterResources.safeParse(actor.sheet_data.resources);
    const res = parsed.success ? parsed.data : { ...EMPTY_RESOURCES };
    const trackers = [...res.trackers];
    let t = trackers.find((k) => k.name.toLowerCase() === source.toLowerCase());
    if (!t) {
      if (trackers.length >= 20)
        return reject('VALIDATION_FAILED', 'Too many counters on this sheet.');
      t = { name: source, max, used: 0, reset: feature === 'second-wind' ? 'short' : 'long' };
      trackers.push(t);
    }
    if (t.used >= t.max)
      return reject('VALIDATION_FAILED', `No uses of ${source} left. Rest to get them back.`);
    const i = trackers.indexOf(t);
    trackers[i] = { ...t, used: t.used + 1 };
    resources = { ...res, trackers };
  }
  if (feature === 'rage' && x.conditions.includes('Raging')) {
    return reject('VALIDATION_FAILED', `${x.name} is already raging.`);
  }
  if (feature === 'second-wind' && isDeadPc(x)) {
    return reject('VALIDATION_FAILED', `${x.name} has died.`);
  }
  const label = feature.startsWith('cunning-')
    ? `Cunning Action: ${feature === 'cunning-dash' ? 'Dash' : feature === 'cunning-disengage' ? 'Disengage' : 'Hide'}`
    : source;
  const no = await spendEconomy(tx, x, 'bonus', label);
  if (no) return no;
  if (resources) {
    await tx.query(
      `UPDATE actors SET sheet_data = jsonb_set(sheet_data, '{resources}', $2::jsonb),
              version = version + 1, updated_at = now() WHERE id = $1`,
      [actor.id, JSON.stringify(resources)],
    );
  }
  const rolls: RollEntry[] = [];
  const addCondition = async (mark: string, rounds: number | null) => {
    if (x.conditions.includes(mark)) return;
    await tx.query(
      `UPDATE combatants SET conditions = conditions || $2::jsonb,
              condition_rounds = condition_rounds || $3::jsonb WHERE id = $1`,
      [x.id, JSON.stringify([mark]), JSON.stringify(rounds ? { [mark]: rounds } : {})],
    );
    x.conditions = [...x.conditions, mark];
  };
  let text: string;
  if (feature === 'second-wind') {
    const rolled = await recordRoll(
      tx,
      campaignId,
      profileId,
      `1d10+${d.level}`,
      `${x.name}: Second Wind`,
      'public',
    );
    rolls.push(rolled.entry);
    await applyHp(tx, x, rolled.total);
    text = `${x.name} catches a Second Wind and regains ${rolled.total} HP.`;
  } else if (feature === 'rage') {
    await addCondition('Raging', null);
    text = `${x.name} flies into a Rage! (+${rageDamage(d.level)} damage on Strength attacks; resists bludgeoning, piercing and slashing.)`;
  } else if (feature === 'cunning-dash') {
    await tx.query(`UPDATE combatants SET dashed = true WHERE id = $1`, [x.id]);
    text = `${x.name} dashes (Cunning Action).`;
  } else if (feature === 'cunning-disengage') {
    await addCondition('Disengaged', 1);
    text = `${x.name} disengages (Cunning Action).`;
  } else {
    text = `${x.name} tries to hide (Cunning Action). The DM may ask for a Stealth check.`;
  }
  await writeLog(tx, enc.id, enc.round, { text, dmOnly: x.isHidden });
  return { rolls };
}

/**
 * Initiative bonus per combatant: a player character's sheet (the builder's rules when it
 * was built there, e.g. Alert; else its Dexterity), an SRD monster's Dexterity by name,
 * otherwise +0.
 */
async function initiativeBonuses(
  tx: Queryable,
  campaignId: string,
  targets: readonly CanonicalCombatant[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const mod = (score: unknown) =>
    typeof score === 'number' && Number.isFinite(score) ? Math.floor((score - 10) / 2) : 0;
  const actorIds = targets.flatMap((x) => (x.actorId ? [x.actorId] : []));
  const actors = new Map<
    string,
    { ability_scores: Record<string, unknown>; sheet_data: Record<string, unknown> }
  >();
  if (actorIds.length) {
    const r = await tx.query<{
      id: string;
      ability_scores: Record<string, unknown>;
      sheet_data: Record<string, unknown>;
    }>(
      `SELECT id, ability_scores, sheet_data FROM actors WHERE campaign_id = $1 AND id = ANY($2::uuid[])`,
      [campaignId, actorIds],
    );
    for (const row of r.rows) actors.set(row.id, row);
  }
  const homebrew = actors.size
    ? asEngineHomebrew((await loadHomebrew(tx, campaignId)).homebrew)
    : null;
  for (const x of targets) {
    const a = x.actorId ? actors.get(x.actorId) : undefined;
    if (a) {
      const build = CharacterBuildSchema.safeParse(a.sheet_data.build);
      const levels = LevelEntrySchema.array().safeParse(a.sheet_data.levels ?? []);
      let bonus = mod(a.ability_scores.dex);
      if (build.success) {
        try {
          bonus = withHomebrew(
            homebrew,
            () =>
              deriveSheet(
                build.data as CharacterBuild,
                (levels.success ? levels.data : []) as LevelEntry[],
              ).initiative,
          );
        } catch {
          // an incomplete build: fall back to Dexterity
        }
      }
      out.set(x.id, bonus);
    } else {
      out.set(x.id, mod(monsterForCombatant(x.statBlock ?? x.name)?.abilities.dex));
    }
  }
  return out;
}
