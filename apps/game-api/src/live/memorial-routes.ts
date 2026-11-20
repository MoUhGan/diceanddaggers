import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ERROR_CODES, UpdateDeathRequest, type DeathRecord } from '@vtt/shared';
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
 * The Memorial (owner request 2026-11-20): every character who died in this campaign, with
 * their obituary.
 *
 *   GET   …/memorial              → { data: DeathRecord[] }, newest first — any member
 *   PATCH …/memorial/:deathId     → { lastWords }                        — DM side
 *
 * Outsiders get 404. Deaths are written by the combat commands (deaths.ts), never here.
 */

type Row = {
  id: string;
  name: string;
  cause: DeathRecord['cause'];
  details: DeathRecord['details'];
  funny_line: string;
  last_words: string;
  died_at: Date;
  revived_at: Date | null;
  revived_how: string | null;
};

const toRecord = (r: Row): DeathRecord => ({
  id: r.id,
  name: r.name,
  cause: r.cause,
  details: r.details ?? {},
  funnyLine: r.funny_line,
  lastWords: r.last_words,
  diedAt: r.died_at.toISOString(),
  revivedAt: r.revived_at ? r.revived_at.toISOString() : null,
  revivedHow: r.revived_how,
});

const COLUMNS = `id, name, cause, details, funny_line, last_words, died_at, revived_at, revived_how`;

export function registerMemorialRoutes(app: FastifyInstance, db: Queryable): void {
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };

  app.get(
    '/api/campaigns/:campaignId/memorial',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<{ data: DeathRecord[] }> => {
      const campaignId = uuidParam(req, 'campaignId');
      await accessOf(req, campaignId);
      const r = await db.query<Row>(
        `SELECT ${COLUMNS} FROM character_deaths
          WHERE campaign_id = $1 ORDER BY died_at DESC LIMIT 200`,
        [campaignId],
      );
      reply.header('cache-control', 'private, no-store');
      return { data: r.rows.map(toRecord) };
    },
  );

  app.patch(
    '/api/campaigns/:campaignId/memorial/:deathId',
    { config: { access: { campaign: 'campaign.read' } }, bodyLimit: 16 * 1024 },
    async (req): Promise<{ data: DeathRecord }> => {
      const campaignId = uuidParam(req, 'campaignId');
      const deathId = uuidParam(req, 'deathId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'combat.manage')) throw forbidden('Only the DM can write the last words.');
      const parsed = UpdateDeathRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'The last words are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const r = await db.query<Row>(
        `UPDATE character_deaths SET last_words = $3
          WHERE id = $2 AND campaign_id = $1
          RETURNING ${COLUMNS}`,
        [campaignId, deathId, parsed.data.lastWords],
      );
      const row = r.rows[0];
      if (!row) throw notFound();
      return { data: toRecord(row) };
    },
  );
}
