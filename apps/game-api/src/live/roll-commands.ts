import { randomInt } from 'node:crypto';
import { DiceError, rollDice } from '@vtt/game-engine';
import { hasGrant, type RollEntry, type RollMode, type RollRequestCommand } from '@vtt/shared';
import type { Queryable } from '../security/campaign-access.js';
import { can, type Standing } from '../security/capabilities.js';
import type { CommandSpec, Rejection } from './command-pipeline.js';

/**
 * `roll.request` → `roll.recorded` (REALTIME_PROTOCOL.md §8.3) — MVP-1.
 *
 * The server parses the bounded grammar and generates every face with `crypto.randomInt`.
 * Spectators cannot roll; players go through the usual play gate (pipeline). Who may read
 * a roll is decided by `canSeeRoll` — the ONE rule used by live fan-out and the REST log.
 */

/** DM and co-DMs holding `dm_notes.read` see rolls made "to the DM". */
export const seesDmRolls = (a: Standing) =>
  a.isOwner ||
  a.role === 'dm' ||
  (a.role === 'co_dm' && hasGrant(a.permissions, a.role, 'dm_notes.read'));

export function canSeeRoll(
  viewer: Standing & { profileId: string },
  roll: { rollMode: RollMode; rolledByProfileId: string },
): boolean {
  if (roll.rolledByProfileId === viewer.profileId) return true;
  if (roll.rollMode === 'public') return true;
  if (roll.rollMode === 'dm_only') return seesDmRolls(viewer);
  return false; // self_only
}

export type RollRow = {
  id: string;
  rolled_by_profile_id: string;
  display_name: string;
  expression: string;
  dice_terms: RollEntry['terms'];
  modifier_total: number;
  total: number;
  roll_mode: RollMode;
  reason: string;
  created_at: Date;
};

export const toRollEntry = (r: RollRow): RollEntry => ({
  id: r.id,
  rolledBy: { profileId: r.rolled_by_profile_id, displayName: r.display_name },
  expression: r.expression,
  terms: r.dice_terms,
  modifierTotal: r.modifier_total,
  total: r.total,
  rollMode: r.roll_mode,
  reason: r.reason,
  createdAt: r.created_at.toISOString(),
});

const ROLL_SELECT = `SELECT d.id, d.rolled_by_profile_id, p.display_name, d.expression, d.dice_terms,
       d.modifier_total, d.total, d.roll_mode, d.reason, d.created_at
  FROM dice_rolls d JOIN profiles p ON p.id = d.rolled_by_profile_id`;

/** Newest first; filtered in SQL by the same rule as `canSeeRoll`. */
export async function listRolls(
  db: Queryable,
  campaignId: string,
  viewer: Standing & { profileId: string },
  limit = 50,
): Promise<RollEntry[]> {
  const r = await db.query<RollRow>(
    `${ROLL_SELECT}
      WHERE d.campaign_id = $1
        AND (d.roll_mode = 'public' OR d.rolled_by_profile_id = $2
             OR (d.roll_mode = 'dm_only' AND $3::boolean))
      ORDER BY d.created_at DESC, d.id DESC LIMIT $4`,
    [campaignId, viewer.profileId, seesDmRolls(viewer), limit],
  );
  return r.rows.map(toRollEntry);
}

export type RollRecorded = RollEntry;

/**
 * Turn-based rolling (owner decision 2026-11-18): during combat a player whose character is
 * in the fight rolls only on that character's turn, or with a free roll (the DM asked for
 * one, or they used their reaction). The DM always may; players not in the fight may too.
 */
async function turnGate(
  tx: Queryable,
  campaignId: string,
  access: Standing & { profileId: string },
): Promise<Rejection | null> {
  if (can(access, 'combat.manage')) return null;
  const enc = (
    await tx.query<{ active: string | null; active_name: string | null }>(
      `SELECT e.active_combatant_id AS active, a.name AS active_name
         FROM combat_encounters e LEFT JOIN combatants a ON a.id = e.active_combatant_id
        WHERE e.campaign_id = $1`,
      [campaignId],
    )
  ).rows[0];
  if (!enc?.active) return null; // no combat, or turns not started yet
  const mine = (
    await tx.query<{ id: string; free_rolls: number }>(
      `SELECT c.id, c.free_rolls
         FROM combatants c JOIN actors a ON a.id = c.actor_id
         JOIN combat_encounters e ON e.id = c.encounter_id
        WHERE e.campaign_id = $1 AND a.kind = 'pc' AND a.owner_profile_id = $2
        ORDER BY c.free_rolls DESC
          FOR UPDATE OF c`,
      [campaignId, access.profileId],
    )
  ).rows;
  if (mine.length === 0 || mine.some((c) => c.id === enc.active)) return null;
  const free = mine.find((c) => c.free_rolls > 0);
  if (free) {
    await tx.query(
      `UPDATE combatants SET free_rolls = free_rolls - 1,
              roll_request = CASE WHEN free_rolls - 1 > 0 THEN roll_request END
        WHERE id = $1`,
      [free.id],
    );
    return null;
  }
  return {
    reject: 'FORBIDDEN',
    message: `Wait for your turn: it is ${enc.active_name ?? 'someone else'}'s turn.`,
  };
}

export const rollRequest: CommandSpec<RollRequestCommand, RollRecorded> = {
  type: 'roll.request',
  eventType: 'roll.recorded',
  allowed: (a) => a.role !== 'spectator',
  denied: {
    message: 'Spectators cannot roll dice.',
    targetType: 'campaign',
    targetId: (cmd) => cmd.campaignId,
  },
  async execute({ tx, cmd, access }) {
    const gate = await turnGate(tx, cmd.campaignId, access);
    if (gate) return gate;
    let result;
    try {
      result = rollDice(cmd.payload.expression, (sides) => randomInt(1, sides + 1));
    } catch (e) {
      if (e instanceof DiceError) return { reject: 'VALIDATION_FAILED', message: e.message };
      throw e;
    }
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO dice_rolls (campaign_id, rolled_by_profile_id, expression, dice_terms, modifier_total, total, roll_mode, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        cmd.campaignId,
        access.profileId,
        result.expression,
        JSON.stringify(result.terms),
        result.modifierTotal,
        result.total,
        cmd.payload.rollMode,
        cmd.payload.reason,
      ],
    );
    const row = (await tx.query<RollRow>(`${ROLL_SELECT} WHERE d.id = $1`, [inserted.rows[0]?.id]))
      .rows[0];
    if (!row) throw new Error('roll not readable');
    const entry = toRollEntry(row);
    const audience =
      cmd.payload.rollMode === 'public'
        ? 'party'
        : cmd.payload.rollMode === 'dm_only'
          ? 'dm'
          : 'owner';
    return { event: { sceneId: null, audience, payload: { rollId: entry.id } }, data: entry };
  },
};
