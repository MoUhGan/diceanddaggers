import { encounterDifficulty, monsterForCombatant } from '@vtt/game-engine';
import type { Queryable } from '../security/campaign-access.js';

/**
 * Auto-balance (owner request 2026-11-18): scale the monsters' HP so the fight matches the
 * DM's chosen difficulty for the party actually in it. SRD 5.2.1 "XP Budget per Character":
 * the budget is the per-character amount for each player character's level, added up; the
 * monsters' XP is compared with it, and their HP is scaled by budget / XP (from their
 * original HP, so it never compounds), keeping the damage they have already taken.
 * The scale is held between ×0.5 and ×2.5; beyond that the note says to add or remove
 * monsters, because HP alone would distort the fight.
 */
const MIN = 0.5;
const MAX = 2.5;

export async function rebalance(
  tx: Queryable,
  campaignId: string,
  encounterId: string,
  restore: boolean,
): Promise<void> {
  const enc = (
    await tx.query<{ balance: string | null }>(
      `SELECT balance FROM combat_encounters WHERE id = $1`,
      [encounterId],
    )
  ).rows[0];
  const target = enc?.balance as 'low' | 'moderate' | 'high' | null | undefined;
  if (!target && !restore) return;

  const rows = (
    await tx.query<{
      id: string;
      name: string;
      stat_block: string | null;
      hp_max: number | null;
      hp_current: number | null;
      hp_base: number | null;
      kind: string | null;
      level: number | null;
    }>(
      `SELECT c.id, c.name, c.stat_block, c.hp_max, c.hp_current, c.hp_base, a.kind, a.level
         FROM combatants c LEFT JOIN actors a ON a.id = c.actor_id
        WHERE c.encounter_id = $1`,
      [encounterId],
    )
  ).rows;
  const monsters = rows
    .filter((r) => r.kind !== 'pc' && r.hp_max !== null)
    .map((r) => ({ ...r, def: monsterForCombatant(r.stat_block ?? r.name) }));

  let factor = 1;
  let note = '';
  if (target && !restore) {
    // The party: player characters in the fight; else every chosen character in the campaign.
    let levels = rows.filter((r) => r.kind === 'pc').map((r) => Math.max(1, r.level ?? 1));
    if (!levels.length) {
      levels = (
        await tx.query<{ level: number | null }>(
          `SELECT level FROM actors WHERE campaign_id = $1 AND kind = 'pc' AND is_selected
             AND creation_status <> 'retired'`,
          [campaignId],
        )
      ).rows.map((r) => Math.max(1, r.level ?? 1));
    }
    const xp = monsters.reduce((t, m) => t + (m.def?.xp ?? 0), 0);
    if (!levels.length || xp === 0) {
      note = !levels.length
        ? 'No player characters yet: nothing to balance against.'
        : 'No SRD monsters with XP in the fight yet.';
    } else {
      const budget = encounterDifficulty(levels, xp).budget[target];
      const raw = budget / xp;
      factor = Math.round(Math.max(MIN, Math.min(MAX, raw)) * 100) / 100;
      const who = `${levels.length} player${levels.length === 1 ? '' : 's'} (level${levels.length === 1 ? '' : 's'} ${levels.join(', ')})`;
      note =
        `${target[0]?.toUpperCase()}${target.slice(1)} for ${who}: budget ${budget.toLocaleString('en-US')} XP, ` +
        `monsters ${xp.toLocaleString('en-US')} XP → monster HP ×${factor}.` +
        (raw > MAX
          ? ' Still too easy at the limit: add more monsters.'
          : raw < MIN
            ? ' Still too hard at the limit: remove some monsters.'
            : '');
    }
  }

  for (const m of monsters) {
    const base = m.hp_base ?? m.hp_max ?? 1;
    const max = Math.max(1, Math.round(base * factor));
    const taken = (m.hp_max ?? max) - (m.hp_current ?? m.hp_max ?? max);
    const current = m.hp_current === 0 ? 0 : Math.max(0, Math.min(max, max - taken));
    await tx.query(
      `UPDATE combatants SET hp_max = $2, hp_current = $3, hp_base = $4 WHERE id = $1`,
      [m.id, max, current, restore || !target ? null : base],
    );
  }
  await tx.query(`UPDATE combat_encounters SET balance_note = $2 WHERE id = $1`, [
    encounterId,
    note || null,
  ]);
}
