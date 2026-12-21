import type { FastifyInstance } from 'fastify';
import type { PartyHealthEntry } from '@vtt/shared';
import { uuidParam } from '../http/params.js';
import {
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';

type Row = {
  id: string;
  name: string;
  class_label: string | null;
  portrait_asset_id: string | null;
  is_mine: boolean;
  hp_current: number;
  hp_max: number;
  temp_hp: number;
};

/**
 * `GET …/party-health`: the chosen characters' hit points, for any member (playtest
 * 2026-12-20). Player characters only, so no monster or DM note can appear. Outsiders get 404.
 */
export function registerPartyHealthRoute(app: FastifyInstance, db: Queryable): void {
  const access = { campaign: 'campaign.read' } as const;
  app.get('/api/campaigns/:campaignId/party-health', { config: { access } }, async (req, reply) => {
    const campaignId = uuidParam(req, 'campaignId');
    const { profileId } = requirePrincipal(req.principal);
    if (!(await loadCampaignAccess(db, campaignId, profileId))) throw notFound();
    const rows = await db.query<Row>(
      `SELECT a.id, a.name, NULLIF(a.sheet_data->'identity'->>'classLabel', '') AS class_label,
              a.portrait_asset_id, a.owner_profile_id = $2 AS is_mine,
              a.hp_current, a.hp_max, a.temp_hp
         FROM campaign_members m
         JOIN actors a ON a.id = m.selected_actor_id AND a.campaign_id = m.campaign_id
        WHERE m.campaign_id = $1 AND m.is_active AND a.kind = 'pc' AND a.hp_max > 0
          AND a.creation_status NOT IN ('rejected', 'retired')
        ORDER BY a.name, a.id`,
      [campaignId, profileId],
    );
    const data: PartyHealthEntry[] = rows.rows.map((r) => ({
      actorId: r.id,
      name: r.name,
      classLabel: r.class_label,
      portraitAssetId: r.portrait_asset_id,
      isMine: r.is_mine,
      hp: { current: r.hp_current, max: r.hp_max, temp: r.temp_hp },
    }));
    reply.header('cache-control', 'private, no-store');
    return { data, meta: { requestId: req.id } };
  });
}
