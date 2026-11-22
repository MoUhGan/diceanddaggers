import { MAGIC_ITEMS } from '@vtt/game-engine/magic-items';
import { ERROR_CODES, MAX_WISHES, WishSetRequest, WishStatusRequest, type Wish } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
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
import { can, type CampaignAccess } from '../security/capabilities.js';
import type { TxPool } from './backpack-routes.js';

const ITEM_NAMES = new Map(MAGIC_ITEMS.map((i) => [i.id, i.name]));

/**
 * Magic item wishes (owner request 2026-11-22). Optional; up to three per character; an SRD
 * magic item or the player's own idea. Only the character's owner and the DM side can see
 * them (other players get 404, so a wish stays a surprise). The DM marks each one.
 */
export function registerWishRoutes(app: FastifyInstance, db: TxPool): void {
  const one = '/api/campaigns/:campaignId/actors/:actorId/wishes';

  async function guard(q: Queryable, campaignId: string, actorId: string, a: CampaignAccess) {
    const row = (
      await q.query<{ owner_profile_id: string | null }>(
        `SELECT owner_profile_id FROM actors WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
        [actorId, campaignId],
      )
    ).rows[0];
    if (!row) throw notFound();
    if (row.owner_profile_id !== a.profileId && !can(a, 'characters.manage_all')) throw notFound();
  }

  async function list(q: Queryable, actorId: string): Promise<Wish[]> {
    return (
      await q.query<{
        id: string;
        srd_item_id: string | null;
        wish: string;
        reason: string;
        status: Wish['status'];
      }>(
        `SELECT id, srd_item_id, wish, reason, status FROM character_wishes
          WHERE actor_id = $1 ORDER BY sort_order, created_at, id`,
        [actorId],
      )
    ).rows.map((r) => ({
      id: r.id,
      srdItemId: r.srd_item_id,
      wish: r.wish,
      reason: r.reason,
      status: r.status,
    }));
  }

  async function inTx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  const access = async (campaignId: string, profileId: string) => {
    const a = await loadCampaignAccess(db, campaignId, profileId);
    if (!a) throw notFound();
    return a;
  };

  app.get(one, { config: { access: { campaign: 'campaign.read' } } }, async (req, reply) => {
    const campaignId = uuidParam(req, 'campaignId');
    const actorId = uuidParam(req, 'actorId');
    const a = await access(campaignId, requirePrincipal(req.principal).profileId);
    await guard(db, campaignId, actorId, a);
    reply.header('cache-control', 'private, no-store');
    return { data: { wishes: await list(db, actorId) }, meta: { requestId: req.id } };
  });

  app.put(one, { config: { access: { campaign: 'campaign.read' } } }, async (req, reply) => {
    const campaignId = uuidParam(req, 'campaignId');
    const actorId = uuidParam(req, 'actorId');
    const a = await access(campaignId, requirePrincipal(req.principal).profileId);
    const parsed = WishSetRequest.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        `Up to ${MAX_WISHES} wishes, each with a name or an idea.`,
        {},
        validationDetails(parsed.error.issues),
      );
    }
    if (a.status === 'archived') {
      throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
    }
    for (const w of parsed.data.wishes) {
      if (w.srdItemId && !ITEM_NAMES.has(w.srdItemId)) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'That magic item is not in the list.',
        );
      }
    }
    const wishes = await inTx(async (tx) => {
      await guard(tx, campaignId, actorId, a);
      // One writer at a time per character.
      await tx.query(`SELECT 1 FROM actors WHERE id = $1 FOR UPDATE`, [actorId]);
      const before = await list(tx, actorId);
      const kept = new Set<string>();
      for (const [n, w] of parsed.data.wishes.entries()) {
        // An SRD item always carries its real name.
        const text = (w.srdItemId && ITEM_NAMES.get(w.srdItemId)) || w.wish;
        const old = w.id ? before.find((b) => b.id === w.id) : undefined;
        if (old) {
          kept.add(old.id);
          // A changed wish is a new request: the DM's mark starts over.
          const changed = old.wish !== text || old.srdItemId !== w.srdItemId;
          await tx.query(
            `UPDATE character_wishes SET srd_item_id = $2, wish = $3, reason = $4, sort_order = $5,
                    status = CASE WHEN $6 THEN 'new' ELSE status END, updated_at = now()
              WHERE id = $1`,
            [old.id, w.srdItemId, text, w.reason, n, changed],
          );
        } else {
          await tx.query(
            `INSERT INTO character_wishes (campaign_id, actor_id, srd_item_id, wish, reason, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [campaignId, actorId, w.srdItemId, text, w.reason, n],
          );
        }
      }
      const gone = before.filter((b) => !kept.has(b.id)).map((b) => b.id);
      if (gone.length) {
        await tx.query(`DELETE FROM character_wishes WHERE id = ANY($1::uuid[])`, [gone]);
      }
      return list(tx, actorId);
    });
    reply.header('cache-control', 'private, no-store');
    return { data: { wishes }, meta: { requestId: req.id } };
  });

  app.post(
    '/api/campaigns/:campaignId/wishes/:wishId/status',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const wishId = uuidParam(req, 'wishId');
      const a = await access(campaignId, requirePrincipal(req.principal).profileId);
      if (!can(a, 'characters.manage_all')) throw forbidden('Only the DM marks wishes.');
      const parsed = WishStatusRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Pick planned, declined or new.');
      }
      const r = await db.query<{ actor_id: string }>(
        `UPDATE character_wishes SET status = $3, updated_at = now()
          WHERE id = $1 AND campaign_id = $2 RETURNING actor_id`,
        [wishId, campaignId, parsed.data.status],
      );
      const actorId = r.rows[0]?.actor_id;
      if (!actorId) throw notFound();
      reply.header('cache-control', 'private, no-store');
      return { data: { wishes: await list(db, actorId) }, meta: { requestId: req.id } };
    },
  );

  app.get(
    '/api/campaigns/:campaignId/wishes',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await access(campaignId, requirePrincipal(req.principal).profileId);
      if (!can(a, 'characters.manage_all')) throw forbidden('Only the DM sees every wish.');
      const characters = await campaignWishes(db, campaignId);
      reply.header('cache-control', 'private, no-store');
      return { data: { characters }, meta: { requestId: req.id } };
    },
  );
}

/** Every active character's wishes in a campaign (for the DM and the AI story builder). */
export async function campaignWishes(q: Queryable, campaignId: string) {
  const rows = (
    await q.query<{
      actor_id: string;
      name: string;
      class_label: string | null;
      owner: string;
      id: string;
      srd_item_id: string | null;
      wish: string;
      reason: string;
      status: Wish['status'];
    }>(
      `SELECT a.id AS actor_id, a.name,
              COALESCE(NULLIF(a.sheet_data #>> '{identity,classLabel}', ''),
                       a.sheet_data #>> '{build,classId}') AS class_label,
              p.display_name AS owner,
              w.id, w.srd_item_id, w.wish, w.reason, w.status
         FROM character_wishes w
         JOIN actors a ON a.id = w.actor_id
         JOIN profiles p ON p.id = a.owner_profile_id
        WHERE w.campaign_id = $1 AND a.kind = 'pc'
          AND COALESCE(a.creation_status, '') NOT IN ('retired', 'rejected')
        ORDER BY a.name, a.id, w.sort_order, w.created_at`,
      [campaignId],
    )
  ).rows;
  const out: {
    actorId: string;
    name: string;
    classLabel: string | null;
    ownerDisplayName: string;
    wishes: Wish[];
  }[] = [];
  for (const r of rows) {
    let c = out.find((x) => x.actorId === r.actor_id);
    if (!c) {
      c = {
        actorId: r.actor_id,
        name: r.name,
        classLabel: r.class_label,
        ownerDisplayName: r.owner,
        wishes: [],
      };
      out.push(c);
    }
    c.wishes.push({
      id: r.id,
      srdItemId: r.srd_item_id,
      wish: r.wish,
      reason: r.reason,
      status: r.status,
    });
  }
  return out;
}
