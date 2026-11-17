import { randomUUID } from 'node:crypto';
import type { HomebrewContent } from '@vtt/game-engine';
import {
  ERROR_CODES,
  HomebrewDoc,
  SaveHomebrewRequest,
  withHomebrewIds,
  type HomebrewResponse,
  type HomebrewSaved,
} from '@vtt/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';

/**
 * Campaign homebrew (owner request 2026-11-17).
 *
 *   GET …/homebrew → { homebrew, version }  — every member (players build with it)
 *   PUT …/homebrew → save the whole document — the DM (owner, or co-DM with
 *                    actor.manage_all); If-Match: the version loaded ("0" = none yet).
 *
 * A class or species some character was built with cannot be removed (their sheets need it).
 */

const EMPTY: HomebrewSaved = { classes: [], species: [] };

/** The campaign's homebrew, as the engine uses it (empty when none). */
export async function loadHomebrew(
  db: Queryable,
  campaignId: string,
): Promise<{ homebrew: HomebrewSaved; version: number }> {
  const r = await db.query<{ content: unknown; version: string }>(
    `SELECT content, version::text FROM campaign_homebrew WHERE campaign_id = $1`,
    [campaignId],
  );
  const row = r.rows[0];
  const parsed = row ? HomebrewDoc.safeParse(row.content) : null;
  return {
    homebrew: parsed?.success ? (parsed.data as HomebrewSaved) : EMPTY,
    version: row ? Number(row.version) : 0,
  };
}
/** The shared schema and the engine type describe the same shape. */
export const asEngineHomebrew = (h: HomebrewSaved): HomebrewContent => h as HomebrewContent;

function ifMatch(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  const m = typeof h === 'string' ? /^"(\d{1,15})"$/.exec(h.trim()) : null;
  return m ? Number(m[1]) : null;
}

export function registerHomebrewRoutes(app: FastifyInstance, db: Queryable): void {
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };

  app.get(
    '/api/campaigns/:campaignId/homebrew',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<HomebrewResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      await accessOf(req, campaignId);
      reply.header('cache-control', 'private, no-store');
      return { data: await loadHomebrew(db, campaignId), meta: { requestId: req.id } };
    },
  );

  app.put(
    '/api/campaigns/:campaignId/homebrew',
    { config: { access: { campaign: 'campaign.read' } }, bodyLimit: 512 * 1024 },
    async (req, reply): Promise<HomebrewResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'characters.manage_all')) throw forbidden('Only the DM can change homebrew.');
      if (a.status === 'archived') {
        throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
      }
      const expected = ifMatch(req);
      if (expected === null) {
        throw new ApiError(
          428,
          'PRECONDITION_REQUIRED',
          'Send If-Match with the version you are editing.',
        );
      }
      const parsed = SaveHomebrewRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some homebrew fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const doc = withHomebrewIds(parsed.data.homebrew, () => randomUUID().slice(0, 8));
      // Characters built with a class/species that is being removed would break.
      const kept = [...doc.classes.map((c) => c.id), ...doc.species.map((s) => s.id)];
      const inUse = await db.query<{ name: string }>(
        `SELECT name FROM actors
          WHERE campaign_id = $1 AND kind = 'pc'
            AND ((sheet_data->'build'->>'classId' LIKE 'hb-%' AND NOT (sheet_data->'build'->>'classId' = ANY($2::text[])))
              OR (sheet_data->'build'->>'speciesId' LIKE 'hb-%' AND NOT (sheet_data->'build'->>'speciesId' = ANY($2::text[]))))
          LIMIT 3`,
        [campaignId, kept],
      );
      if (inUse.rowCount) {
        throw new ApiError(
          409,
          'INVALID_STATE',
          `Characters use what you removed (${inUse.rows.map((r) => r.name).join(', ')}). Keep it, or change those characters first.`,
        );
      }
      const profileId = requirePrincipal(req.principal).profileId;
      const r =
        expected === 0
          ? await db.query<{ version: string }>(
              `INSERT INTO campaign_homebrew (campaign_id, content, version, updated_by_profile_id)
               VALUES ($1, $2, 1, $3)
               ON CONFLICT (campaign_id) DO NOTHING RETURNING version::text`,
              [campaignId, JSON.stringify(doc), profileId],
            )
          : await db.query<{ version: string }>(
              `UPDATE campaign_homebrew
                  SET content = $2, version = version + 1, updated_by_profile_id = $3, updated_at = now()
                WHERE campaign_id = $1 AND version = $4 RETURNING version::text`,
              [campaignId, JSON.stringify(doc), profileId, expected],
            );
      const saved = r.rows[0];
      if (!saved) {
        throw new ApiError(
          412,
          ERROR_CODES.PRECONDITION_FAILED,
          'Homebrew changed elsewhere. Reload and try again.',
        );
      }
      reply.header('cache-control', 'private, no-store');
      return {
        data: { homebrew: doc, version: Number(saved.version) },
        meta: { requestId: req.id },
      };
    },
  );
}
