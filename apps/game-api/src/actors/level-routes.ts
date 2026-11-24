import { randomInt } from 'node:crypto';
import {
  applySpellEdit,
  checkLevelChoices,
  withHomebrew,
  classById,
  deriveSheet,
  MAX_SUPPORTED_LEVEL,
  speciesById,
  type CharacterBuild,
  type LevelEntry,
} from '@vtt/game-engine';
import {
  CharacterBuildSchema,
  ERROR_CODES,
  GrantMilestoneRequest,
  LevelEntrySchema,
  LevelUpRequest,
  SpellEditRequest,
  type CharacterResponse,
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
import { asEngineHomebrew, loadHomebrew } from '../homebrew/homebrew-routes.js';
import type { CharacterStore } from './character-store.js';

/**
 * Milestone leveling (owner request 2026-11-17).
 *
 *   POST …/milestone {level}            DM (owner, or co-DM with actor.manage_all): every active
 *                                      player's character below that level may level up to it.
 *   POST …/actors/:actorId/level-up     the owner or the DM: gain ONE level. HP gain = the hit
 *                                      die's fixed average or a server roll, + Con modifier
 *                                      (min 1), + species bonus. Recorded in sheet_data.levels.
 *
 * The level-up wizard (features, subclass, ASI, spells) builds on this.
 */

const FIXED: Record<number, number> = { 6: 4, 8: 5, 10: 6, 12: 7 };

function ifMatch(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  const m = typeof h === 'string' ? /^"(\d{1,15})"$/.exec(h.trim()) : null;
  return m ? Number(m[1]) : null;
}
const invalid = (issues: Parameters<typeof validationDetails>[0]) =>
  new ApiError(
    422,
    ERROR_CODES.VALIDATION_FAILED,
    'Some fields are not valid.',
    {},
    validationDetails(issues),
  );

export function registerLevelRoutes(
  app: FastifyInstance,
  db: Queryable,
  characters: CharacterStore,
): void {
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };

  app.post(
    '/api/campaigns/:campaignId/milestone',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'characters.manage_all')) throw forbidden('Only the DM can grant a level.');
      if (a.status === 'archived') {
        throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
      }
      const parsed = GrantMilestoneRequest.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      const { level } = parsed.data;
      // Characters of ACTIVE players, still in play, below that level.
      const r = await db.query<{ name: string }>(
        `UPDATE actors a SET level_up_to = GREATEST(COALESCE(a.level_up_to, 0), $2)
           FROM campaign_members m
          WHERE a.campaign_id = $1 AND a.kind = 'pc'
            AND a.creation_status NOT IN ('retired', 'rejected')
            AND COALESCE(a.level, 1) < $2
            AND m.campaign_id = a.campaign_id AND m.profile_id = a.owner_profile_id
            AND m.is_active AND m.role = 'player'
          RETURNING a.name`,
        [campaignId, level],
      );
      await db.query(
        `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
         VALUES ($1, $2, 'character.milestone', 'campaign', $5, 'success', $3, $4)`,
        [
          a.profileId,
          campaignId,
          req.id,
          JSON.stringify({ level, characters: r.rowCount ?? 0 }),
          campaignId,
        ],
      );
      return {
        data: { level, characters: r.rows.map((x) => x.name) },
        meta: { requestId: req.id },
      };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/level-up',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const a = await accessOf(req, campaignId);
      const parsed = LevelUpRequest.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      const expected = ifMatch(req);
      if (expected === null) {
        throw new ApiError(
          428,
          'PRECONDITION_REQUIRED',
          'Send If-Match with the version you are editing.',
        );
      }
      const row = (
        await db.query<{
          owner_profile_id: string | null;
          level: number | null;
          level_up_to: number | null;
          ability_scores: Record<string, unknown>;
          sheet_data: Record<string, unknown>;
          creation_status: string;
          version: string;
        }>(
          `SELECT owner_profile_id, level, level_up_to, ability_scores, sheet_data, creation_status,
                  version::text
             FROM actors WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
          [actorId, campaignId],
        )
      ).rows[0];
      if (!row) throw notFound();
      const owner = row.owner_profile_id === a.profileId;
      if (!owner && !can(a, 'characters.manage_all')) {
        throw forbidden('You can only level up your own character.');
      }
      if (row.creation_status === 'retired' || row.creation_status === 'rejected') {
        throw new ApiError(409, 'INVALID_STATE', 'This character can no longer level up.');
      }
      const level = row.level ?? 1;
      if (!row.level_up_to || row.level_up_to <= level) {
        throw new ApiError(409, 'INVALID_STATE', 'The DM has not granted a new level yet.');
      }
      if (Number(row.version) !== expected) {
        throw new ApiError(
          412,
          ERROR_CODES.PRECONDITION_FAILED,
          'This character changed elsewhere. Reload and try again.',
        );
      }
      const hb = asEngineHomebrew((await loadHomebrew(db, campaignId)).homebrew);
      // Everything below until the UPDATE is synchronous, with the campaign's homebrew active.
      const { entry, after, hpDelta } = withHomebrew(hb, () => {
        // Hit die: from the builder's class, else the one the player names.
        const build = CharacterBuildSchema.safeParse(row.sheet_data.build);
        const cls = build.success ? classById(build.data.classId) : undefined;
        const species = build.success ? speciesById(build.data.speciesId) : undefined;
        const die = cls?.hitDie ?? parsed.data.hitDie;
        if (!die) {
          throw new ApiError(
            422,
            ERROR_CODES.VALIDATION_FAILED,
            'Choose your class’s hit die (d6, d8, d10 or d12).',
            {},
            [{ field: 'hitDie', message: 'Choose your hit die.' }],
          );
        }
        const next = level + 1;
        const stored = LevelEntrySchema.array().safeParse(row.sheet_data.levels ?? []);
        const history = (stored.success ? stored.data : []) as LevelEntry[];
        // Builder-made characters (levels 2–5): the wizard's choices are checked here.
        const b = build.success ? (build.data as CharacterBuild) : null;
        const wizard = b !== null && next <= MAX_SUPPORTED_LEVEL;
        const choices = wizard ? (parsed.data.choices ?? {}) : {};
        const before = b ? deriveSheet(b, history) : null;
        if (wizard && b && before) {
          const problems = checkLevelChoices(
            b,
            history,
            next,
            choices,
            {
              cantrips: before.spells.cantrips.map((x) => x.id),
              spellbook: before.spells.spellbook.map((x) => x.id),
            },
            before.scores,
          );
          if (problems.length > 0) {
            throw new ApiError(
              422,
              ERROR_CODES.VALIDATION_FAILED,
              problems[0]?.message ?? 'Some level-up choices are not valid.',
              {},
              problems,
            );
          }
        }
        const con = before
          ? before.scores.con
          : typeof row.ability_scores.con === 'number'
            ? row.ability_scores.con
            : 10;
        const conMod = Math.floor((con - 10) / 2);
        const rolled = parsed.data.hp === 'roll' ? randomInt(1, die + 1) : null;
        const gain = Math.max(1, (rolled ?? FIXED[die] ?? 1) + conMod) + (species?.hpPerLevel ?? 0);
        const entry: LevelEntry = {
          level: next,
          hitDie: die,
          method: parsed.data.hp,
          roll: rolled,
          conMod,
          hpGain: gain,
          ...choices,
        };
        const after = b ? deriveSheet(b, [...history, entry]) : null;
        // HP: builder characters are re-derived (an ASI to Con counts); others just add the gain.
        const hpDelta = after && before ? after.hpMax - before.hpMax : gain;
        return { entry, after, hpDelta };
      });
      const stored = LevelEntrySchema.array().safeParse(row.sheet_data.levels ?? []);
      const history = (stored.success ? stored.data : []) as LevelEntry[];
      const next = level + 1;
      const updated = await db.query(
        `UPDATE actors
            SET level = $3, hp_max = hp_max + $4, hp_current = GREATEST(0, hp_current + $4),
                level_up_to = CASE WHEN level_up_to <= $3 THEN NULL ELSE level_up_to END,
                sheet_data = jsonb_set(sheet_data, '{levels}', $5::jsonb),
                ability_scores = COALESCE($7::jsonb, ability_scores),
                armor_class = COALESCE($8, armor_class),
                version = version + 1, updated_at = now()
          WHERE id = $1 AND campaign_id = $2 AND version = $6`,
        [
          actorId,
          campaignId,
          next,
          hpDelta,
          JSON.stringify([...history, entry]),
          expected,
          after ? JSON.stringify(after.scores) : null,
          after ? after.armorClass : null,
        ],
      );
      if (!updated.rowCount) {
        throw new ApiError(
          412,
          ERROR_CODES.PRECONDITION_FAILED,
          'This character changed elsewhere. Reload and try again.',
        );
      }
      const r = await characters.get(campaignId, a, actorId);
      if (r.kind !== 'ok') throw notFound();
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  // Change spells on a builder character (owner request 2026-11-23): the prepared list any
  // time (the rules allow it after a Long Rest); cantrips only while it is a draft, or by the DM.
  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/spells',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const a = await accessOf(req, campaignId);
      if (a.status === 'archived') {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'This campaign is archived, so characters are read-only.',
        );
      }
      const parsed = SpellEditRequest.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      const expected = ifMatch(req);
      if (expected === null) {
        throw new ApiError(
          428,
          'PRECONDITION_REQUIRED',
          'Send If-Match with the version you are editing.',
        );
      }
      const row = (
        await db.query<{
          owner_profile_id: string | null;
          sheet_data: Record<string, unknown>;
          creation_status: string;
          version: string;
        }>(
          `SELECT owner_profile_id, sheet_data, creation_status, version::text
             FROM actors WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
          [actorId, campaignId],
        )
      ).rows[0];
      if (!row) throw notFound();
      const manager = can(a, 'characters.manage_all');
      if (row.owner_profile_id !== a.profileId && !manager) {
        throw forbidden('You can only change your own character’s spells.');
      }
      if (row.creation_status === 'retired' || row.creation_status === 'rejected') {
        throw new ApiError(409, 'INVALID_STATE', 'This character can no longer be changed.');
      }
      if (Number(row.version) !== expected) {
        throw new ApiError(
          412,
          ERROR_CODES.PRECONDITION_FAILED,
          'This character changed elsewhere. Reload and try again.',
        );
      }
      const build = CharacterBuildSchema.safeParse(row.sheet_data.build);
      if (!build.success) {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'Only characters made in the builder can change spells here.',
        );
      }
      const stored = LevelEntrySchema.array().safeParse(row.sheet_data.levels ?? []);
      const history = (stored.success ? stored.data : []) as LevelEntry[];
      const hb = asEngineHomebrew((await loadHomebrew(db, campaignId)).homebrew);
      const out = withHomebrew(hb, () =>
        applySpellEdit(build.data as CharacterBuild, history, parsed.data, {
          cantrips: row.creation_status === 'draft' || manager,
        }),
      );
      if (out.problems.length > 0) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          out.problems[0]?.message ?? 'Some spell choices are not valid.',
          {},
          out.problems,
        );
      }
      const updated = await db.query(
        `UPDATE actors
            SET sheet_data = jsonb_set(jsonb_set(sheet_data, '{build}', $3::jsonb), '{levels}', $4::jsonb),
                version = version + 1, updated_at = now()
          WHERE id = $1 AND campaign_id = $2 AND version = $5`,
        [actorId, campaignId, JSON.stringify(out.build), JSON.stringify(out.history), expected],
      );
      if (!updated.rowCount) {
        throw new ApiError(
          412,
          ERROR_CODES.PRECONDITION_FAILED,
          'This character changed elsewhere. Reload and try again.',
        );
      }
      const r = await characters.get(campaignId, a, actorId);
      if (r.kind !== 'ok') throw notFound();
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );
}
