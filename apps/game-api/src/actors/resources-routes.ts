import { randomInt } from 'node:crypto';
import {
  classById,
  deriveSheet,
  withHomebrew,
  type CharacterBuild,
  type LevelEntry,
} from '@vtt/game-engine';
import {
  CharacterBuildSchema,
  CharacterResources,
  EMPTY_RESOURCES,
  ERROR_CODES,
  LevelEntrySchema,
  ResourceRequest,
  TokenColorRequest,
  type CharacterResources as Resources,
} from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import { asEngineHomebrew, loadHomebrew } from '../homebrew/homebrew-routes.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';
import type { CharacterStore } from './character-store.js';

/**
 * Spell slots, hit dice, counters and rests (owner request 2026-11-18).
 *   POST …/actors/:actorId/resources  — the character's owner or the DM.
 * Short rests roll the hit dice on the server. No If-Match: each click is small and the
 * update is guarded by the version read in the same request (a clash asks to try again).
 */
export function registerResourceRoutes(
  app: FastifyInstance,
  db: Queryable,
  characters: CharacterStore,
): void {
  /** A character's token colour (owner request 2026-11-18): its owner or the DM. */
  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/color',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      const parsed = TokenColorRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Pick one of the colours.');
      }
      const row = (
        await db.query<{ owner_profile_id: string | null }>(
          `SELECT owner_profile_id FROM actors WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
          [actorId, campaignId],
        )
      ).rows[0];
      if (!row) throw notFound();
      if (row.owner_profile_id !== a.profileId && !can(a, 'characters.manage_all')) {
        throw forbidden('You can only colour your own character.');
      }
      await db.query(
        `UPDATE actors SET sheet_data = jsonb_set(sheet_data, '{tokenColor}', to_jsonb($3::text)),
                version = version + 1, updated_at = now()
          WHERE id = $1 AND campaign_id = $2`,
        [actorId, campaignId, parsed.data.color],
      );
      reply.header('cache-control', 'private, no-store');
      return { data: { color: parsed.data.color }, meta: { requestId: req.id } };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/resources',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      const parsed = ResourceRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'That change is not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const row = (
        await db.query<{
          owner_profile_id: string | null;
          level: number | null;
          hp_max: number;
          hp_current: number;
          ability_scores: Record<string, unknown>;
          sheet_data: Record<string, unknown>;
          version: string;
        }>(
          `SELECT owner_profile_id, level, hp_max, hp_current, ability_scores, sheet_data, version::text
             FROM actors WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
          [actorId, campaignId],
        )
      ).rows[0];
      if (!row) throw notFound();
      if (row.owner_profile_id !== a.profileId && !can(a, 'characters.manage_all')) {
        throw forbidden('You can only change your own character.');
      }
      if (a.status === 'archived') {
        throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
      }

      const level = Math.max(1, row.level ?? 1);
      const res: Resources = (() => {
        const p = CharacterResources.safeParse(row.sheet_data.resources);
        return p.success ? p.data : { ...EMPTY_RESOURCES };
      })();
      // Slots and hit die from the builder's rules when the character was built there.
      const build = CharacterBuildSchema.safeParse(row.sheet_data.build);
      const levels = LevelEntrySchema.array().safeParse(row.sheet_data.levels ?? []);
      let slotMax: number[] = Array<number>(9).fill(9);
      let pact = false;
      if (build.success) {
        const hb = asEngineHomebrew((await loadHomebrew(db, campaignId)).homebrew);
        try {
          const d = withHomebrew(hb, () =>
            deriveSheet(
              build.data as CharacterBuild,
              (levels.success ? levels.data : []) as LevelEntry[],
            ),
          );
          slotMax = d.spellcasting?.slotsByLevel ?? [];
          pact = !!d.spellcasting?.pact;
        } catch {
          // incomplete build: no limits we can trust
        }
      }
      const hitDie = (build.success ? classById(build.data.classId)?.hitDie : undefined) ?? 8;
      const con = typeof row.ability_scores.con === 'number' ? row.ability_scores.con : 10;
      const conMod = Math.floor((con - 10) / 2);

      const p = parsed.data;
      let hp = row.hp_current;
      let tempReset = false;
      let message = '';
      const used = [...res.slotsUsed];
      switch (p.op) {
        case 'slot': {
          const i = p.level - 1;
          const max = slotMax[i] ?? 0;
          const next = Math.max(0, Math.min(max, (used[i] ?? 0) + p.delta));
          if (next === (used[i] ?? 0)) {
            throw new ApiError(
              409,
              'INVALID_STATE',
              p.delta > 0
                ? `No level ${p.level} slots left.`
                : 'No slot of that level to get back.',
            );
          }
          while (used.length <= i) used.push(0);
          used[i] = next;
          message =
            p.delta > 0 ? `Used a level ${p.level} slot.` : `Got a level ${p.level} slot back.`;
          break;
        }
        case 'tracker': {
          const t = res.trackers.find((x) => x.name === p.name);
          if (!t) throw notFound();
          t.used = Math.max(0, Math.min(t.max, t.used + p.delta));
          message = `${t.name}: ${t.max - t.used} of ${t.max} left.`;
          break;
        }
        case 'trackers':
          res.trackers = p.trackers.map((t) => ({ ...t, used: Math.min(t.used, t.max) }));
          message = 'Counters saved.';
          break;
        case 'shortRest': {
          const n = Math.min(p.hitDice, level - res.hitDiceUsed);
          const rolls = Array.from({ length: n }, () => randomInt(1, hitDie + 1));
          const healed = rolls.reduce((t, r) => t + Math.max(0, r + conMod), 0);
          hp = Math.min(row.hp_max, row.hp_current + healed);
          res.hitDiceUsed += n;
          for (const t of res.trackers) if (t.reset === 'short') t.used = 0;
          if (pact) used.length = 0;
          message = n
            ? `Short rest: rolled ${rolls.join(' + ')} (d${hitDie}${conMod ? `, ${conMod > 0 ? '+' : ''}${conMod} each` : ''}) → +${hp - row.hp_current} HP.`
            : 'Short rest: no hit dice spent.';
          break;
        }
        case 'longRest': {
          hp = row.hp_max;
          tempReset = true;
          used.length = 0;
          res.hitDiceUsed = Math.max(0, res.hitDiceUsed - Math.max(1, Math.floor(level / 2)));
          for (const t of res.trackers) t.used = 0;
          message = 'Long rest: full HP, spell slots and abilities restored.';
          break;
        }
      }
      res.slotsUsed = used;
      const updated = await db.query(
        `UPDATE actors
            SET hp_current = $3, temp_hp = CASE WHEN $4 THEN 0 ELSE temp_hp END,
                sheet_data = jsonb_set(sheet_data, '{resources}', $5::jsonb),
                version = version + 1, updated_at = now()
          WHERE id = $1 AND campaign_id = $2 AND version = $6`,
        [actorId, campaignId, hp, tempReset, JSON.stringify(res), row.version],
      );
      if (!updated.rowCount) {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'The sheet changed at the same moment. Try again.',
        );
      }
      const got = await characters.get(campaignId, a, actorId);
      if (got.kind !== 'ok' || got.entry.view !== 'full') throw notFound();
      reply.header('cache-control', 'private, no-store');
      return { data: { sheet: got.entry.sheet, message }, meta: { requestId: req.id } };
    },
  );
}
