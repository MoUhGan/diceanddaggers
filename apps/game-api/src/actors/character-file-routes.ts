import {
  checkCharacterHistory,
  deriveSheet,
  withHomebrew,
  type CharacterBuild,
  type LevelEntry,
} from '@vtt/game-engine';
import { CharacterFile, ERROR_CODES, type CharacterResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import { asEngineHomebrew, loadHomebrew } from '../homebrew/homebrew-routes.js';
import {
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import type { CharacterFail, CharacterStore, ImportedNumbers } from './character-store.js';
import { ensureLibrary } from './my-characters-routes.js';

/**
 * Characters as files (owner request 2026-11-24).
 * - `GET …/actors/:actorId/export`: the owner (or the DM side) downloads the character.
 * - `POST /api/me/library/import`: a character file becomes a new DRAFT in the caller's own
 *   library, with no DM needed. Nothing in the file is trusted: the schema, the builder's
 *   rules and every level-up are checked again, and the numbers are derived here.
 */
export function registerCharacterFileRoutes(
  app: FastifyInstance,
  db: Queryable,
  characters: CharacterStore,
): void {
  const refuse = (r: CharacterFail): never => {
    if (r.kind === 'not_found') throw notFound();
    if (r.kind === 'forbidden') throw new ApiError(403, ERROR_CODES.FORBIDDEN, r.message);
    if (r.kind === 'invalid_state') throw new ApiError(409, 'INVALID_STATE', r.message);
    if (r.kind === 'invalid') {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'Some values are not valid.',
        {},
        r.details,
      );
    }
    throw notFound();
  };

  app.get(
    '/api/campaigns/:campaignId/actors/:actorId/export',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const r = await characters.exportFile(
        uuidParam(req, 'campaignId'),
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'actorId'),
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('cache-control', 'private, no-store');
      return { data: r.kind === 'ok' ? r.file : null, meta: { requestId: req.id } };
    },
  );

  app.post('/api/me/library/import', { config: { access: 'self' } }, async (req, reply) => {
    const profileId = requirePrincipal(req.principal).profileId;
    const parsed = CharacterFile.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'This is not a Dice & Daggers character file, or it was changed by hand.',
        {},
        validationDetails(parsed.error.issues),
      );
    }
    const file = parsed.data.character;
    const libraryId = await ensureLibrary(db, profileId);
    const hb = asEngineHomebrew((await loadHomebrew(db, libraryId)).homebrew);
    let numbers: ImportedNumbers;
    if (file.build) {
      const build = file.build as CharacterBuild;
      const history = (file.levels ?? []) as LevelEntry[];
      const problems = withHomebrew(hb, () => checkCharacterHistory(build, history));
      if (problems.length > 0) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          `This character cannot be imported: ${problems[0]?.message ?? 'its choices are not valid.'}`,
          {},
          problems,
        );
      }
      const d = withHomebrew(hb, () => deriveSheet(build, history));
      numbers = {
        level: 1 + history.length,
        abilityScores: d.scores,
        hpMax: d.hpMax,
        armorClass: d.armorClass,
        speed: { walk: d.speed },
      };
      // The labels follow the build, whatever the file says.
      Object.assign(file.fields, {
        classLabel: d.classLabel,
        speciesLabel: d.speciesLabel,
        backgroundLabel: d.backgroundLabel,
        size: d.size,
      });
    } else {
      // A hand-filled sheet: its numbers, as the sheet editor would accept them.
      numbers = {
        level: file.fields.level ?? null,
        abilityScores: file.fields.abilityScores ?? {},
        hpMax: file.fields.hpMax ?? 1,
        armorClass: file.fields.armorClass ?? null,
        speed: file.fields.speed ?? {},
      };
    }
    const r = await characters.importFile(libraryId, profileId, file, numbers, req.id);
    if (r.kind !== 'ok') refuse(r);
    const access = await loadCampaignAccess(db, libraryId, profileId);
    if (!access || r.kind !== 'ok') throw notFound();
    const got = await characters.get(libraryId, access, r.actorId);
    if (got.kind !== 'ok') refuse(got);
    reply.code(201).header('cache-control', 'private, no-store');
    const out: CharacterResponse = {
      data: got.kind === 'ok' ? got.entry : (null as never),
      meta: { requestId: req.id },
    };
    return out;
  });
}
