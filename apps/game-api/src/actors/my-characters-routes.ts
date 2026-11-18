import type { MyCharactersResponse } from '@vtt/shared';
import { CREATION_STATUSES, type CreationStatus } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { requirePrincipal, type Queryable } from '../security/campaign-access.js';

/**
 * `GET /api/me/characters` (owner request 2026-11-18): the signed-in person's OWN player
 * characters across every campaign they are an active member of (deleted campaigns and
 * left campaigns excluded). Only their own characters — nobody else's — so no campaign
 * capability is involved beyond the membership join.
 */
export function registerMyCharactersRoutes(app: FastifyInstance, db: Queryable): void {
  app.get(
    '/api/me/characters',
    { config: { access: 'self' } },
    async (req, reply): Promise<MyCharactersResponse> => {
      const { profileId } = requirePrincipal(req.principal);
      const r = await db.query<{
        id: string;
        name: string;
        class_label: string | null;
        level: number | null;
        creation_status: string;
        is_selected: boolean;
        campaign_id: string;
        campaign_name: string;
        campaign_status: string;
        role: string;
        updated_at: Date;
        portrait_asset_id: string | null;
      }>(
        `SELECT a.id, a.name, a.sheet_data->'identity'->>'classLabel' AS class_label, a.level,
                a.creation_status, (m.selected_actor_id IS NOT DISTINCT FROM a.id) AS is_selected,
                c.id AS campaign_id, c.name AS campaign_name, c.status AS campaign_status, m.role,
                a.updated_at, a.portrait_asset_id
           FROM actors a
           JOIN campaign_members m
             ON m.campaign_id = a.campaign_id AND m.profile_id = a.owner_profile_id AND m.is_active
           JOIN campaigns c ON c.id = a.campaign_id AND c.deleted_at IS NULL
          WHERE a.owner_profile_id = $1 AND a.kind = 'pc'
          ORDER BY (c.status = 'archived'), a.updated_at DESC
          LIMIT 200`,
        [profileId],
      );
      reply.header('cache-control', 'private, no-store');
      return {
        data: r.rows.map((x) => ({
          id: x.id,
          name: x.name,
          classLabel: x.class_label,
          level: x.level,
          status: (CREATION_STATUSES as readonly string[]).includes(x.creation_status)
            ? (x.creation_status as CreationStatus)
            : 'draft',
          isSelected: x.is_selected,
          portraitAssetId: x.portrait_asset_id,
          campaign: {
            id: x.campaign_id,
            name: x.campaign_name,
            status: x.campaign_status,
            myRole: x.role,
          },
          updatedAt: x.updated_at.toISOString(),
        })),
        meta: { requestId: req.id },
      };
    },
  );
}
