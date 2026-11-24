import type { Queryable } from '../security/campaign-access.js';
import { ensureLibrary } from './my-characters-routes.js';

/**
 * Characters belong to their player, not to a campaign (owner request 2026-11-24). A campaign
 * plays its own copy of a character; whenever that copy would drop out of the player's reach
 * (the campaign is deleted, the player leaves or is removed, the DM deletes the character) it
 * is saved first into the player's own library ("Your characters"), with its build, level-ups,
 * progress, backpack and coins. The copy remembers where it came from in `sheet_data.savedFrom`.
 *
 * Not copied: the portrait picture (pictures are stored per campaign) and session-only state
 * (spell slots, conditions), which the player resets on their own sheet.
 */
export type SaveReason = 'campaign_deleted' | 'left_campaign' | 'deleted_by_dm' | 'rescued';

export interface SaveFilter {
  /** Only this player's characters. */
  ownerProfileId?: string;
  /** Only this character. */
  actorId?: string;
  /** Rescue mode: skip characters that already have a saved copy (safe to run again). */
  onlyMissing?: boolean;
}

interface SourceRow {
  id: string;
  owner_profile_id: string;
  name: string;
  level: number | null;
  level_up_to: number | null;
  experience_points: string;
  ability_scores: unknown;
  skills: unknown;
  hp_max: number;
  hp_current: number;
  armor_class: number | null;
  speed: unknown;
  sheet_data: Record<string, unknown> | null;
  creation_status: string;
  campaign_name: string;
}

/** A finished character stays finished; one mid-review is simply ready again at home. */
const STATUS_AT_HOME: Record<string, string> = {
  draft: 'draft',
  ready: 'ready',
  pending_review: 'ready',
  approved: 'ready',
  changes_requested: 'ready',
  rejected: 'draft',
  retired: 'retired',
};

/**
 * Save the campaign's player characters (narrowed by `filter`) into their owners' libraries.
 * Run it inside the transaction that removes them from reach, so both happen or neither does.
 * Returns how many copies were made.
 */
export async function saveCharactersToLibraries(
  c: Queryable,
  campaignId: string,
  reason: SaveReason,
  filter: SaveFilter = {},
): Promise<number> {
  const src = await c.query<SourceRow>(
    `SELECT a.id, a.owner_profile_id, a.name, a.level, a.level_up_to, a.experience_points,
            a.ability_scores, a.skills, a.hp_max, a.hp_current, a.armor_class, a.speed,
            a.sheet_data, a.creation_status, c.name AS campaign_name
       FROM actors a JOIN campaigns c ON c.id = a.campaign_id
      WHERE a.campaign_id = $1 AND a.kind = 'pc' AND a.owner_profile_id IS NOT NULL
        AND NOT c.is_library
        AND ($2::uuid IS NULL OR a.owner_profile_id = $2)
        AND ($3::uuid IS NULL OR a.id = $3)`,
    [campaignId, filter.ownerProfileId ?? null, filter.actorId ?? null],
  );
  let made = 0;
  for (const s of src.rows) {
    const libraryId = await ensureLibrary(c, s.owner_profile_id);
    const earlier = await c.query<{ id: string; version: string }>(
      `SELECT id, version FROM actors
        WHERE campaign_id = $1 AND kind = 'pc' AND sheet_data->'savedFrom'->>'actorId' = $2`,
      [libraryId, s.id],
    );
    if (filter.onlyMissing && earlier.rowCount) continue;
    // An earlier saved copy the player never touched is replaced by this newer one.
    for (const e of earlier.rows) {
      if (Number(e.version) === 0) await c.query(`DELETE FROM actors WHERE id = $1`, [e.id]);
    }
    const sheet = { ...(s.sheet_data ?? {}) };
    delete sheet.importedFrom;
    delete sheet.savedFrom;
    const sheetData = {
      ...sheet,
      savedFrom: { actorId: s.id, campaignId, campaignName: s.campaign_name, reason },
    };
    const ins = await c.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, level, level_up_to,
                           experience_points, ability_scores, skills, hp_max, hp_current, temp_hp,
                           armor_class, speed, sheet_data, creation_status, creation_profile)
       VALUES ($1, $2, 'pc', $3, $4, $5, $6, $7, $8, $9, $10, 0, $11, $12,
               jsonb_set($13::jsonb, '{savedFrom,at}', to_jsonb(now())), $14,
               (SELECT settings->'characters'->>'completenessProfile' FROM campaigns WHERE id = $1))
       RETURNING id`,
      [
        libraryId,
        s.owner_profile_id,
        s.name,
        s.level,
        s.level_up_to,
        s.experience_points,
        JSON.stringify(s.ability_scores ?? {}),
        JSON.stringify(s.skills ?? {}),
        s.hp_max,
        Math.min(Math.max(s.hp_current, 0), s.hp_max),
        s.armor_class,
        JSON.stringify(s.speed ?? {}),
        JSON.stringify(sheetData),
        STATUS_AT_HOME[s.creation_status] ?? 'draft',
      ],
    );
    const copyId = ins.rows[0]?.id;
    if (!copyId) throw new Error('saved character insert returned nothing');
    await c.query(
      `INSERT INTO actor_items (campaign_id, actor_id, name, kind, quantity, weight_lb, value_cp,
                                equipped, attuned, notes, sort_order)
       SELECT $1, $2, name, kind, quantity, weight_lb, value_cp, equipped, attuned, notes, sort_order
         FROM actor_items WHERE actor_id = $3`,
      [libraryId, copyId, s.id],
    );
    await c.query(
      `INSERT INTO actor_purses (actor_id, campaign_id, cp, sp, ep, gp, pp, seeded_at)
       SELECT $1, $2, cp, sp, ep, gp, pp, seeded_at FROM actor_purses WHERE actor_id = $3`,
      [copyId, libraryId, s.id],
    );
    await c.query(
      `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, metadata)
       VALUES ($1, $2, 'character.saved_to_library', 'actor', $3, 'success', $4)`,
      [s.owner_profile_id, libraryId, copyId, JSON.stringify({ from: s.id, reason })],
    );
    made++;
  }
  return made;
}

/**
 * A deleted campaign came back: its characters are reachable again, so the copies saved when
 * it was deleted go away, unless the player has changed them since (then both are kept).
 */
export async function dropUntouchedSavedCopies(c: Queryable, campaignId: string): Promise<void> {
  await c.query(
    `DELETE FROM actors
      WHERE kind = 'pc' AND version = 0
        AND sheet_data->'savedFrom'->>'campaignId' = $1
        AND sheet_data->'savedFrom'->>'reason' IN ('campaign_deleted', 'rescued')
        AND campaign_id IN (SELECT id FROM campaigns WHERE is_library)`,
    [campaignId],
  );
}
