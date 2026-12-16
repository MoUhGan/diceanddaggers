import { creatureName, parseMonsterList } from '@vtt/game-engine';
import {
  DEFAULT_LAYERS,
  freeSpotNear,
  savedStarts,
  startSpot,
  StoryDoc,
  chapterPartyLevel,
  sanitizeCampaignSettings,
  type BuildScenesResponse,
} from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import type { TxPool } from '../actors/backpack-routes.js';
import { tokensOnScene } from '../live/start-spots.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';

/** A fresh scene: 30 × 20 squares of 50 px, enough room for most fights. */
export const BUILT_SCENE = { cols: 30, rows: 20, cellPx: 50 } as const;

function sizeOf(size: string | undefined): number {
  const s = (size ?? '').toLowerCase();
  if (s.startsWith('large')) return 2;
  if (s.startsWith('huge')) return 3;
  if (s.startsWith('gargantuan')) return 4;
  return 1;
}

/** One creature token to stage: its label (an SRD name gets its stat block in combat) and size. */
export type StagedCreature = { label: string; size: number };

/** "3 Goblins, 1 Bugbear" → one entry per creature, in the order written. */
export function creaturesFor(monsters: string, partyLevel: number): StagedCreature[] {
  return parseMonsterList(monsters, partyLevel).flatMap((m) => {
    const label = (m.standIn || !m.monster ? creatureName(m.label) : m.monster.name).slice(0, 100);
    const size = sizeOf(m.monster?.size);
    return Array.from({ length: Math.min(m.count, 20) }, () => ({ label, size }));
  });
}

/**
 * A new scene with the built-in layers, inside the caller's transaction. Returns its id and
 * the id of its tokens layer.
 */
export async function insertScene(
  c: Queryable,
  campaignId: string,
  name: string,
  dims = {
    width: BUILT_SCENE.cols * BUILT_SCENE.cellPx,
    height: BUILT_SCENE.rows * BUILT_SCENE.cellPx,
  },
): Promise<{ sceneId: string; tokensLayerId: string }> {
  const settings = await c.query<{ settings: unknown }>(
    `SELECT settings FROM campaigns WHERE id = $1`,
    [campaignId],
  );
  const unit = sanitizeCampaignSettings(settings.rows[0]?.settings).gridDistanceUnit;
  const ins = await c.query<{ id: string }>(
    `INSERT INTO scenes (campaign_id, name, background_asset_id, grid_type, grid_cell_px, grid_offset_x,
                         grid_offset_y, width_px, height_px, grid_units_per_cell, grid_unit_label, sort_order)
     VALUES ($1, $2, NULL, 'square', $3, 0, 0, $4, $5, 5, $6,
             (SELECT COALESCE(max(sort_order) + 10, 0) FROM scenes WHERE campaign_id = $1))
     RETURNING id`,
    [campaignId, name.slice(0, 120), BUILT_SCENE.cellPx, dims.width, dims.height, unit],
  );
  const sceneId = ins.rows[0]?.id;
  if (!sceneId) throw new Error('scene insert returned nothing');
  let tokensLayerId = '';
  for (const l of DEFAULT_LAYERS) {
    const r = await c.query<{ id: string }>(
      `INSERT INTO scene_layers (campaign_id, scene_id, layer_key, sort_order, default_visibility, is_locked)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [campaignId, sceneId, l.key, l.sortOrder, l.defaultVisibility, l.isLocked],
    );
    if (l.key === 'tokens') tokensLayerId = r.rows[0]?.id ?? '';
  }
  return { sceneId, tokensLayerId };
}

/**
 * Stage creatures as HIDDEN tokens (only the DM sees them) around the scene's ENEMY start
 * spot (owner request 2026-12-16; the right side of the map until the DM sets one), on the
 * nearest free squares, so the party starts at its own spot. Starting combat with the map's
 * tokens gives each one its stat block.
 */
export async function stageCreatures(
  c: Queryable,
  campaignId: string,
  sceneId: string,
  tokensLayerId: string,
  creatures: StagedCreature[],
  cols: number = BUILT_SCENE.cols,
  rows: number = BUILT_SCENE.rows,
): Promise<number> {
  const settings = (
    await c.query<{ settings: unknown }>(`SELECT settings FROM scenes WHERE id = $1`, [sceneId])
  ).rows[0]?.settings;
  const spot = startSpot(savedStarts(settings), 'enemies', cols, rows);
  const taken = await tokensOnScene(c, campaignId, sceneId);
  let placed = 0;
  for (const cr of creatures) {
    const at = freeSpotNear(spot, cr.size, taken, cols, rows);
    if (!at) break; // no room left: the DM adds the rest from the tray
    await c.query(
      `INSERT INTO tokens (campaign_id, scene_id, layer_id, label, position_x, position_y,
                           width_cells, height_cells, visibility)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7, 'dm')`,
      [campaignId, sceneId, tokensLayerId, cr.label, at.x, at.y, cr.size],
    );
    taken.push({ position: at, size: { width: cr.size, height: cr.size } });
    placed++;
  }
  return placed;
}

/**
 * Scenes from the story (owner request 2026-11-24): `POST …/story/build-scenes` makes one map
 * scene for every place in the story that has none yet (a blank square grid, named after the
 * place), stages the place's encounter monsters on it as hidden tokens, and links the place to
 * its scene. Safe to run again after editing the story: places with a live scene are kept.
 * DM only (story write + scene management).
 */
export function registerBuildScenesRoute(app: FastifyInstance, db: TxPool): void {
  app.post(
    '/api/campaigns/:campaignId/story/build-scenes',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<BuildScenesResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const profileId = requirePrincipal(req.principal).profileId;
      const c = await db.connect();
      try {
        await c.query('BEGIN');
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) throw notFound();
        if (!can(a, 'story.write') || !can(a, 'scenes.manage')) {
          throw forbidden('Only the DM can build scenes from the story.');
        }
        if (a.status === 'archived') {
          throw new ApiError(
            409,
            'INVALID_STATE',
            'Unarchive the campaign before building scenes.',
          );
        }
        const row = (
          await c.query<{ story: unknown; version: string }>(
            `SELECT story, version::text FROM campaign_stories WHERE campaign_id = $1 FOR UPDATE`,
            [campaignId],
          )
        ).rows[0];
        const parsed = row ? StoryDoc.safeParse(row.story) : null;
        if (!row || !parsed?.success) {
          throw new ApiError(409, 'INVALID_STATE', 'Save a story first, then build its scenes.');
        }
        const story = parsed.data;
        const live = new Map(
          (
            await c.query<{ id: string; bare: boolean }>(
              `SELECT id, background_asset_id IS NULL AS bare FROM scenes WHERE campaign_id = $1 AND NOT is_archived`,
              [campaignId],
            )
          ).rows.map((r) => [r.id, r.bare] as const),
        );
        /** Scenes with no map picture yet: the page paints them next. */
        const unpainted: string[] = [];
        let created = 0;
        let kept = 0;
        let monsters = 0;
        for (const ch of story.chapters) {
          const level = chapterPartyLevel(story, ch.id);
          for (const l of ch.locations) {
            if (l.sceneId && live.has(l.sceneId)) {
              kept++;
              if (live.get(l.sceneId)) unpainted.push(l.sceneId);
              continue;
            }
            const { sceneId, tokensLayerId } = await insertScene(c, campaignId, l.name);
            const creatures = l.encounters.flatMap((e) => creaturesFor(e.monsters, level));
            monsters += await stageCreatures(c, campaignId, sceneId, tokensLayerId, creatures);
            l.sceneId = sceneId;
            unpainted.push(sceneId);
            created++;
          }
        }
        let version = Number(row.version);
        if (created > 0) {
          version = Number(
            (
              await c.query<{ version: string }>(
                `UPDATE campaign_stories
                    SET story = $2, version = version + 1, updated_by_profile_id = $3, updated_at = now()
                  WHERE campaign_id = $1 RETURNING version::text`,
                [campaignId, JSON.stringify(story), profileId],
              )
            ).rows[0]?.version ?? version,
          );
        }
        await c.query('COMMIT');
        reply.header('cache-control', 'private, no-store');
        return {
          data: { created, kept, monsters, version, unpainted },
          meta: { requestId: req.id },
        };
      } catch (err) {
        await c.query('ROLLBACK');
        throw err;
      } finally {
        c.release();
      }
    },
  );
}
