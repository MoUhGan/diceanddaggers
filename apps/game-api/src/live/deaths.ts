import { randomUUID } from 'node:crypto';
import { monsterForCombatant, obituaryLine } from '@vtt/game-engine';
import type { Queryable } from '../security/campaign-access.js';

/**
 * Character deaths and the Memorial (owner request 2026-11-20). A death is written in the
 * same transaction as the HP / death-save change that caused it, with the facts the
 * obituary needs and one funny line picked for good. Reading and editing it is in
 * memorial-routes.ts.
 */

export type DeathCause = 'saves' | 'massive' | 'damage';

/** "1/4" → 0.25, "2" → 2. */
function crNumber(cr: string | undefined): number | null {
  if (!cr) return null;
  const [a, b] = cr.split('/').map(Number);
  if (a === undefined || !Number.isFinite(a)) return null;
  return b ? a / b : a;
}

const titleCase = (s: string) =>
  s.replace(/(^|[\s-])([a-z])/g, (_m, p, c: string) => p + c.toUpperCase());

/** Record a player character's death. Call once, when the third failure lands. */
export async function recordDeath(
  tx: Queryable,
  combatantId: string,
  cause: DeathCause,
  natOnes = 0,
): Promise<void> {
  const row = (
    await tx.query<{
      campaign_id: string;
      actor_id: string | null;
      name: string;
      last_hit: { by: string; with: string; amount: number; type: string; round: number } | null;
      round: number;
      level: number | null;
      class_id: string | null;
      species_id: string | null;
    }>(
      `SELECT c.campaign_id, c.actor_id, c.name, c.last_hit, e.round,
              a.level, a.sheet_data->'build'->>'classId' AS class_id,
              a.sheet_data->'build'->>'speciesId' AS species_id
         FROM combatants c
         JOIN combat_encounters e ON e.id = c.encounter_id
         LEFT JOIN actors a ON a.id = c.actor_id
        WHERE c.id = $1`,
      [combatantId],
    )
  ).rows[0];
  if (!row) return;
  const hit = row.last_hit;
  const killer = hit?.by ? monsterForCombatant(hit.by) : null;
  const classLabel =
    [row.species_id, row.class_id]
      .filter((x): x is string => !!x)
      .map((x) => titleCase(x.replace(/[-_]/g, ' ')))
      .join(' ') || null;
  const id = randomUUID();
  const details = {
    classLabel,
    level: row.level,
    killedBy: hit?.by ?? null,
    weapon: hit?.with ?? null,
    damage: hit?.amount ?? null,
    damageType: hit?.type || null,
    round: row.round,
    natOnes,
  };
  const funny = obituaryLine(
    row.name,
    {
      cause,
      natOnes,
      round: row.round,
      killedBy: hit?.by ?? null,
      killerCr: crNumber(killer?.cr),
    },
    id,
  );
  await tx.query(
    `INSERT INTO character_deaths (id, campaign_id, actor_id, name, cause, details, funny_line)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [id, row.campaign_id, row.actor_id, row.name, cause, JSON.stringify(details), funny],
  );
}

/** A dead character came back: stamp the newest open death record. */
export async function markRevived(tx: Queryable, actorId: string, how: string): Promise<void> {
  await tx.query(
    `UPDATE character_deaths SET revived_at = now(), revived_how = $2
      WHERE id = (SELECT id FROM character_deaths
                   WHERE actor_id = $1 AND revived_at IS NULL
                   ORDER BY died_at DESC LIMIT 1)`,
    [actorId, how],
  );
}

/** Whether this campaign allows the Light weapon's extra attack (the official rule: yes). */
export async function offhandAttacks(tx: Queryable, campaignId: string): Promise<boolean> {
  const r = await tx.query<{ off: boolean | null }>(
    `SELECT settings->>'offhandAttacks' = 'false' AS off FROM campaigns WHERE id = $1`,
    [campaignId],
  );
  return r.rows[0]?.off !== true;
}

/** The campaign's knockdown house rule (settings JSON; anything unknown = 'none'). */
export async function knockdownRule(
  tx: Queryable,
  campaignId: string,
): Promise<'none' | 'exhaustion' | 'rising_dc'> {
  const r = (
    await tx.query<{ rule: string | null }>(
      `SELECT settings->>'knockdownRule' AS rule FROM campaigns WHERE id = $1`,
      [campaignId],
    )
  ).rows[0]?.rule;
  return r === 'exhaustion' || r === 'rising_dc' ? r : 'none';
}
