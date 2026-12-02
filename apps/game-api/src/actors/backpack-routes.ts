import {
  deriveSheet,
  guessItemKind,
  MAX_ATTUNED,
  startingBackpack,
  withHomebrew,
  type CharacterBuild,
  type LevelEntry,
} from '@vtt/game-engine';
import {
  BackpackRequest,
  CharacterBuildSchema,
  COIN_KINDS,
  LootNoticesSeenRequest,
  LootRequest,
  type CoinKind,
  ERROR_CODES,
  LevelEntrySchema,
  type Backpack,
  type BackpackItem,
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
import { can, type CampaignAccess } from '../security/capabilities.js';

export type TxPool = Queryable & {
  connect(): Promise<Queryable & { release(): void }>;
};

const COIN_NAMES = { cp: 'copper', sp: 'silver', ep: 'electrum', gp: 'gold', pp: 'platinum' };

/**
 * The backpack (owner request 2026-11-22; T3.05). Only the character's owner and the DM side
 * read or change it. Every change runs in one transaction that locks the purse row, so two
 * clicks at once cannot spend the same gold twice.
 */
export function registerBackpackRoutes(app: FastifyInstance, db: TxPool): void {
  const path = '/api/campaigns/:campaignId/actors/:actorId/backpack';

  /** Access check; returns the actor's builder data for the first-time seed. */
  async function guard(
    q: Queryable,
    campaignId: string,
    actorId: string,
    a: CampaignAccess,
  ): Promise<{ sheet: Record<string, unknown>; owner: string | null }> {
    const row = (
      await q.query<{ owner_profile_id: string | null; sheet_data: Record<string, unknown> }>(
        `SELECT owner_profile_id, sheet_data FROM actors
          WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
        [actorId, campaignId],
      )
    ).rows[0];
    if (!row) throw notFound();
    if (row.owner_profile_id !== a.profileId && !can(a, 'characters.manage_all')) {
      // Another player's backpack does not exist for this viewer.
      throw notFound();
    }
    return { sheet: row.sheet_data, owner: row.owner_profile_id };
  }

  /**
   * "The DM gave you …" (owner request 2026-12-02): a pop-up for the character's player when
   * someone else (the DM side) puts something in their backpack. Not for one's own changes.
   */
  async function notify(
    tx: Queryable,
    campaignId: string,
    actorId: string,
    owner: string | null,
    giver: string,
    text: string,
  ): Promise<void> {
    if (!owner || owner === giver || !text) return;
    await tx.query(
      `INSERT INTO loot_notices (campaign_id, actor_id, profile_id, text) VALUES ($1, $2, $3, $4)`,
      [campaignId, actorId, owner, text.slice(0, 500)],
    );
  }

  /** Make sure the purse exists; copy the builder's starting gear and gold in once. */
  async function ensure(
    tx: Queryable,
    campaignId: string,
    actorId: string,
    sheet: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO actor_purses (actor_id, campaign_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [actorId, campaignId],
    );
    const purse = (
      await tx.query<{ seeded: boolean }>(
        `SELECT seeded_at IS NOT NULL AS seeded FROM actor_purses WHERE actor_id = $1 FOR UPDATE`,
        [actorId],
      )
    ).rows[0];
    if (!purse || purse.seeded) return;
    const build = CharacterBuildSchema.safeParse(sheet.build);
    if (!build.success) return;
    const levels = LevelEntrySchema.array().safeParse(sheet.levels ?? []);
    let equipment: string[];
    let gold: number;
    try {
      const hb = asEngineHomebrew((await loadHomebrew(tx, campaignId)).homebrew);
      const d = withHomebrew(hb, () =>
        deriveSheet(
          build.data as CharacterBuild,
          (levels.success ? levels.data : []) as LevelEntry[],
        ),
      );
      equipment = d.equipment;
      gold = d.gold;
    } catch {
      return; // the build is not finished yet: seed later
    }
    let order = 0;
    for (const i of startingBackpack(equipment)) {
      await tx.query(
        `INSERT INTO actor_items (campaign_id, actor_id, name, kind, quantity, equipped, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [campaignId, actorId, i.name, i.kind, i.quantity, i.equipped, order++],
      );
    }
    await tx.query(
      `UPDATE actor_purses SET gp = gp + $2, seeded_at = now(), version = version + 1,
              updated_at = now()
        WHERE actor_id = $1`,
      [actorId, Math.max(0, Math.floor(gold))],
    );
  }

  async function read(q: Queryable, actorId: string): Promise<Backpack> {
    const items = await q.query<{
      id: string;
      name: string;
      kind: BackpackItem['kind'];
      quantity: number;
      weight_lb: string | null;
      value_cp: string | null;
      equipped: boolean;
      attuned: boolean;
      notes: string;
    }>(
      `SELECT id, name, kind, quantity, weight_lb::text, value_cp::text, equipped, attuned, notes
         FROM actor_items WHERE actor_id = $1 ORDER BY sort_order, created_at, id`,
      [actorId],
    );
    const p = (
      await q.query<Record<'cp' | 'sp' | 'ep' | 'gp' | 'pp' | 'version', string>>(
        `SELECT cp::text, sp::text, ep::text, gp::text, pp::text, version::text
           FROM actor_purses WHERE actor_id = $1`,
        [actorId],
      )
    ).rows[0];
    return {
      items: items.rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        quantity: r.quantity,
        weightLb: r.weight_lb === null ? null : Number(r.weight_lb),
        valueCp: r.value_cp === null ? null : Number(r.value_cp),
        equipped: r.equipped,
        attuned: r.attuned,
        notes: r.notes,
      })),
      purse: {
        cp: Number(p?.cp ?? 0),
        sp: Number(p?.sp ?? 0),
        ep: Number(p?.ep ?? 0),
        gp: Number(p?.gp ?? 0),
        pp: Number(p?.pp ?? 0),
      },
      version: Number(p?.version ?? 0),
      attuneMax: MAX_ATTUNED,
    };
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

  app.get(path, { config: { access: { campaign: 'campaign.read' } } }, async (req, reply) => {
    const campaignId = uuidParam(req, 'campaignId');
    const actorId = uuidParam(req, 'actorId');
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    const backpack = await inTx(async (tx) => {
      const { sheet } = await guard(tx, campaignId, actorId, a);
      if (a.status !== 'archived') await ensure(tx, campaignId, actorId, sheet);
      return read(tx, actorId);
    });
    reply.header('cache-control', 'private, no-store');
    return { data: { backpack, message: '' }, meta: { requestId: req.id } };
  });

  app.post(path, { config: { access: { campaign: 'campaign.read' } } }, async (req, reply) => {
    const campaignId = uuidParam(req, 'campaignId');
    const actorId = uuidParam(req, 'actorId');
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    const parsed = BackpackRequest.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'That change is not valid.',
        {},
        validationDetails(parsed.error.issues),
      );
    }
    if (a.status === 'archived') {
      throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
    }
    const p = parsed.data;
    const out = await inTx(async (tx) => {
      const { sheet, owner } = await guard(tx, campaignId, actorId, a);
      await ensure(tx, campaignId, actorId, sheet); // also locks the purse row
      const attunedCount = async (except?: string) =>
        Number(
          (
            await tx.query<{ n: string }>(
              `SELECT count(*)::text AS n FROM actor_items
                WHERE actor_id = $1 AND attuned AND ($2::uuid IS NULL OR id <> $2)`,
              [actorId, except ?? null],
            )
          ).rows[0]?.n ?? 0,
        );
      const tooMany = () =>
        new ApiError(
          409,
          'INVALID_STATE',
          `You can be attuned to at most ${MAX_ATTUNED} magic items. Unattune one first.`,
        );
      let message = '';
      switch (p.op) {
        case 'add': {
          const i = p.item;
          if (i.attuned && (await attunedCount()) >= MAX_ATTUNED) throw tooMany();
          await tx.query(
            `INSERT INTO actor_items (campaign_id, actor_id, name, kind, quantity, weight_lb,
                                      value_cp, equipped, attuned, notes, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                     (SELECT COALESCE(max(sort_order), -1) + 1 FROM actor_items WHERE actor_id = $2))`,
            [
              campaignId,
              actorId,
              i.name,
              i.kind ?? guessItemKind(i.name),
              i.quantity ?? 1,
              i.weightLb ?? null,
              i.valueCp ?? null,
              i.equipped ?? false,
              i.attuned ?? false,
              i.notes ?? '',
            ],
          );
          message = `${i.name} goes into the backpack.`;
          await notify(
            tx,
            campaignId,
            actorId,
            owner,
            a.profileId,
            (i.quantity ?? 1) > 1 ? `${i.quantity} × ${i.name}` : i.name,
          );
          break;
        }
        case 'update': {
          const was = (
            await tx.query<{ name: string; attuned: boolean; kind: string }>(
              `SELECT name, attuned, kind FROM actor_items
                WHERE id = $1 AND actor_id = $2 FOR UPDATE`,
              [p.id, actorId],
            )
          ).rows[0];
          if (!was) throw notFound();
          const c = p.changes;
          // A magic item is what the DM handed out (owner request 2026-12-02): its player may
          // equip and attune it, nothing else. The DM side may change anything.
          if (
            was.kind === 'magic' &&
            !can(a, 'characters.manage_all') &&
            Object.keys(c).some((k) => k !== 'equipped' && k !== 'attuned')
          ) {
            throw forbidden('Magic items cannot be changed. Ask the DM.');
          }
          if (c.attuned && !was.attuned && (await attunedCount(p.id)) >= MAX_ATTUNED) {
            throw tooMany();
          }
          const cols: [string, unknown][] = [];
          if (c.name !== undefined) cols.push(['name', c.name]);
          if (c.kind !== undefined) cols.push(['kind', c.kind]);
          if (c.quantity !== undefined) cols.push(['quantity', c.quantity]);
          if (c.weightLb !== undefined) cols.push(['weight_lb', c.weightLb]);
          if (c.valueCp !== undefined) cols.push(['value_cp', c.valueCp]);
          if (c.equipped !== undefined) cols.push(['equipped', c.equipped]);
          if (c.attuned !== undefined) cols.push(['attuned', c.attuned]);
          if (c.notes !== undefined) cols.push(['notes', c.notes]);
          if (cols.length) {
            await tx.query(
              `UPDATE actor_items SET ${cols.map(([k], n) => `${k} = $${n + 3}`).join(', ')},
                      updated_at = now()
                WHERE id = $1 AND actor_id = $2`,
              [p.id, actorId, ...cols.map(([, v]) => v)],
            );
          }
          message = `${c.name ?? was.name} updated.`;
          break;
        }
        case 'remove': {
          const gone = await tx.query<{ name: string }>(
            `DELETE FROM actor_items WHERE id = $1 AND actor_id = $2
                AND ($3::boolean OR kind <> 'magic')
              RETURNING name`,
            [p.id, actorId, can(a, 'characters.manage_all')],
          );
          if (!gone.rowCount) {
            const magic = await tx.query(
              `SELECT 1 FROM actor_items WHERE id = $1 AND actor_id = $2 AND kind = 'magic'`,
              [p.id, actorId],
            );
            if (magic.rowCount) throw forbidden('Only the DM can take a magic item away.');
          }
          if (!gone.rowCount) throw notFound();
          message = `${gone.rows[0]?.name ?? 'The item'} is out of the backpack.`;
          break;
        }
        case 'coins': {
          const now = (
            await tx.query<Record<'cp' | 'sp' | 'ep' | 'gp' | 'pp', string>>(
              `SELECT cp::text, sp::text, ep::text, gp::text, pp::text
                 FROM actor_purses WHERE actor_id = $1`,
              [actorId],
            )
          ).rows[0];
          if (!now) throw notFound();
          const next: Record<string, number> = {};
          const said: string[] = [];
          for (const k of COIN_KINDS) {
            const d = p.delta[k] ?? 0;
            const v = Number(now[k]) + d;
            if (v < 0) {
              throw new ApiError(
                409,
                'INVALID_STATE',
                `Not enough ${COIN_NAMES[k]}: you have ${now[k]} ${k.toUpperCase()}.`,
              );
            }
            if (v > 10_000_000) {
              throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'That is too many coins.');
            }
            next[k] = v;
            if (d) said.push(`${d > 0 ? '+' : ''}${d} ${k.toUpperCase()}`);
          }
          await tx.query(
            `UPDATE actor_purses SET cp = $2, sp = $3, ep = $4, gp = $5, pp = $6
              WHERE actor_id = $1`,
            [actorId, next.cp, next.sp, next.ep, next.gp, next.pp],
          );
          message = said.length ? `Purse: ${said.join(', ')}.` : 'No change.';
          // Coins added by the DM side (not taken away) are a gift.
          await notify(
            tx,
            campaignId,
            actorId,
            owner,
            a.profileId,
            COIN_KINDS.filter((k) => (p.delta[k] ?? 0) > 0)
              .map((k) => `${p.delta[k]} ${k.toUpperCase()}`)
              .join(', '),
          );
          break;
        }
      }
      await tx.query(
        `UPDATE actor_purses SET version = version + 1, updated_at = now() WHERE actor_id = $1`,
        [actorId],
      );
      return { backpack: await read(tx, actorId), message };
    });
    reply.header('cache-control', 'private, no-store');
    return { data: out, meta: { requestId: req.id } };
  });
  /**
   * DM: give an item and/or coins to several characters at once (owner request 2026-11-22).
   * One transaction: everyone gets it or nobody does. Purses are locked in id order so two
   * gives at once cannot deadlock.
   */
  app.post(
    '/api/campaigns/:campaignId/loot',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      if (!can(a, 'characters.manage_all')) throw forbidden('Only the DM can hand out loot.');
      const parsed = LootRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          parsed.error.issues[0]?.message === 'Give an item or some coins.'
            ? 'Give an item or some coins.'
            : 'That gift is not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      if (a.status === 'archived') {
        throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
      }
      const p = parsed.data;
      const ids = [...new Set(p.actorIds.map((x) => x.toLowerCase()))];
      const given = await inTx(async (tx) => {
        const rows = (
          await tx.query<{
            id: string;
            name: string;
            sheet_data: Record<string, unknown>;
            owner_profile_id: string | null;
          }>(
            `SELECT id, name, sheet_data, owner_profile_id FROM actors
              WHERE campaign_id = $1 AND kind = 'pc' AND id = ANY($2::uuid[])
              ORDER BY id`,
            [campaignId, ids],
          )
        ).rows;
        if (rows.length !== ids.length) throw notFound();
        for (const r of rows) await ensure(tx, campaignId, r.id, r.sheet_data);
        // Coins per character, in the order the DM listed them.
        const shares = new Map<string, Record<CoinKind, number>>();
        ids.forEach((id) => shares.set(id, { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }));
        for (const k of COIN_KINDS) {
          const total = p.coins?.[k] ?? 0;
          if (!total) continue;
          if (p.coinMode === 'split') {
            const base = Math.floor(total / ids.length);
            let left = total - base * ids.length;
            for (const id of ids) {
              const s = shares.get(id);
              if (!s) continue;
              s[k] = base + (left > 0 ? 1 : 0);
              if (left > 0) left -= 1;
            }
          } else {
            for (const id of ids) {
              const s = shares.get(id);
              if (s) s[k] = total;
            }
          }
        }
        const out: { actorId: string; name: string; text: string }[] = [];
        for (const id of ids) {
          const r = rows.find((x) => x.id === id);
          if (!r) continue;
          const parts: string[] = [];
          if (p.item) {
            await tx.query(
              `INSERT INTO actor_items (campaign_id, actor_id, name, kind, quantity, value_cp,
                                        notes, sort_order)
               VALUES ($1, $2, $3, $4, $5, $6, $7,
                       (SELECT COALESCE(max(sort_order), -1) + 1 FROM actor_items WHERE actor_id = $2))`,
              [
                campaignId,
                id,
                p.item.name,
                p.item.kind ?? guessItemKind(p.item.name),
                p.item.quantity,
                p.item.valueCp ?? null,
                p.item.notes ?? '',
              ],
            );
            parts.push(p.item.quantity > 1 ? `${p.item.quantity} × ${p.item.name}` : p.item.name);
          }
          const s = shares.get(id) ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
          const coins = COIN_KINDS.filter((k) => s[k] > 0);
          if (coins.length) {
            const after = await tx.query(
              `UPDATE actor_purses SET cp = cp + $2, sp = sp + $3, ep = ep + $4, gp = gp + $5,
                      pp = pp + $6
                WHERE actor_id = $1
                  AND cp + $2 <= 10000000 AND sp + $3 <= 10000000 AND ep + $4 <= 10000000
                  AND gp + $5 <= 10000000 AND pp + $6 <= 10000000`,
              [id, s.cp, s.sp, s.ep, s.gp, s.pp],
            );
            if (!after.rowCount) {
              throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'That is too many coins.');
            }
            parts.push(coins.map((k) => `${s[k]} ${k.toUpperCase()}`).join(', '));
          }
          await tx.query(
            `UPDATE actor_purses SET version = version + 1, updated_at = now() WHERE actor_id = $1`,
            [id],
          );
          await notify(tx, campaignId, id, r.owner_profile_id, a.profileId, parts.join(' and '));
          out.push({ actorId: id, name: r.name, text: parts.join(' and ') || 'nothing' });
        }
        return out;
      });
      reply.header('cache-control', 'private, no-store');
      return {
        data: {
          given,
          message: given.map((g) => `${g.name} gets ${g.text}.`).join(' '),
        },
        meta: { requestId: req.id },
      };
    },
  );

  /** "The DM gave you …": this viewer's own gifts not yet dismissed (owner request 2026-12-02). */
  app.get(
    '/api/campaigns/:campaignId/loot/notices',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      const rows = await db.query<{
        id: string;
        actor_id: string;
        name: string;
        text: string;
        created_at: Date;
      }>(
        `SELECT n.id, n.actor_id, a.name, n.text, n.created_at
           FROM loot_notices n JOIN actors a ON a.id = n.actor_id
          WHERE n.campaign_id = $1 AND n.profile_id = $2 AND n.seen_at IS NULL
            AND a.owner_profile_id = $2
          ORDER BY n.created_at, n.id LIMIT 10`,
        [campaignId, a.profileId],
      );
      reply.header('cache-control', 'private, no-store');
      return {
        data: rows.rows.map((r) => ({
          id: r.id,
          actorId: r.actor_id,
          characterName: r.name,
          text: r.text,
          at: r.created_at.toISOString(),
        })),
        meta: { requestId: req.id },
      };
    },
  );
  /** Dismiss gift pop-ups: only the viewer's own (anyone else's ids change nothing). */
  app.post(
    '/api/campaigns/:campaignId/loot/notices/seen',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      const parsed = LootNoticesSeenRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'That is not a list of notices.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      await db.query(
        `UPDATE loot_notices SET seen_at = now()
          WHERE campaign_id = $1 AND profile_id = $2 AND id = ANY($3::uuid[]) AND seen_at IS NULL`,
        [campaignId, a.profileId, parsed.data.ids],
      );
      reply.code(204);
      return reply.send();
    },
  );
}
