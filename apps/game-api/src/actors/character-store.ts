import { createHash } from 'node:crypto';
import {
  ABILITIES,
  DEFAULT_COMPLETENESS_PROFILE,
  SPEED_MODES,
  healthBand,
  missingFields,
  sanitizeCampaignSettings,
  type CharacterFields,
  type CharacterListEntry,
  type CharacterSheet,
  type CreateCharacterRequest,
  type CreationStatus,
  type ReviewCharacterRequest,
  CharacterBuildSchema,
  LevelEntrySchema,
  CharacterResources,
  EMPTY_RESOURCES,
  CHARACTER_FILE_FORMAT,
  type BackpackItemFields,
  type CharacterFile,
} from '@vtt/shared';
import type pg from 'pg';
import { z } from 'zod';
import { canonicalJson } from '../campaigns/campaign-routes.js';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { loadCampaignAccess, type Queryable } from '../security/campaign-access.js';
import { saveCharactersToLibraries } from './keep-characters.js';

/**
 * Player characters (API_CONTRACTS.md §8.0) — T2.05: create, list, load, update.
 *
 * - Owner = the signed-in caller, always; never taken from a body.
 * - Full sheets go to the owner and to `characters.manage_all` (DM, co-DM with
 *   actor.manage_all); everyone else in the campaign gets the D-4 summary.
 * - Status, profile and submitted revision are written only by server transitions; the
 *   editable surface is `CharacterFields` (strict, validated by the route).
 * - Every write re-resolves access in its transaction and locks the actor row.
 */

type Field = { field: string; message: string };

export type CharacterFail =
  | { kind: 'not_found' }
  | { kind: 'forbidden'; message: string }
  | { kind: 'invalid_state'; message: string }
  | { kind: 'invalid'; details: Field[] }
  | { kind: 'stale' }
  | { kind: 'precondition_required' };

/** The numbers an imported character is stored with (derived from its build when it has one). */
export type ImportedNumbers = {
  level: number | null;
  abilityScores: Record<string, unknown>;
  hpMax: number;
  armorClass: number | null;
  speed: Record<string, unknown>;
};

export type CharacterResult =
  | {
      kind: 'ok';
      entry: CharacterListEntry;
      version: number;
      /** The creation status changed (e.g. a re-review sent it back to draft). */
      statusChanged?: boolean;
    }
  | CharacterFail;
export type CreateCharacterResult =
  | { kind: 'ok'; sheet: CharacterSheet; replay: boolean }
  | { kind: 'key_reused' }
  | { kind: 'in_progress' }
  | CharacterFail;

export interface CharacterStore {
  list(campaignId: string, access: CampaignAccess): Promise<CharacterListEntry[]>;
  get(campaignId: string, access: CampaignAccess, actorId: string): Promise<CharacterResult>;
  create(
    campaignId: string,
    profileId: string,
    body: CreateCharacterRequest,
    idemKey: string,
    requestId: string,
  ): Promise<CreateCharacterResult>;
  update(
    campaignId: string,
    profileId: string,
    actorId: string,
    expectedVersion: number | null,
    changes: CharacterFields,
    requestId: string,
    /** Extra sheet_data keys written with the change (the builder's `build`). */
    extraSheetData?: Record<string, unknown>,
  ): Promise<CharacterResult>;
  /**
   * Bring a copy of one of MY characters from another campaign into this one (owner request
   * 2026-11-18). Same rules as creating a character; the copy starts as a draft, not
   * chosen, with no uploaded files, map tokens or pending level-up, and records where it
   * came from. The original is untouched.
   */
  importFrom(
    campaignId: string,
    profileId: string,
    sourceActorId: string,
    requestId: string,
  ): Promise<{ kind: 'ok'; actorId: string } | CharacterFail>;
  /**
   * The character as a file (owner request 2026-11-24): its owner or the DM side with
   * characters.manage_all. Sheet, builder choices, level-ups, backpack and coins; no
   * uploads (portrait, sheet PDF) and nothing about the campaign.
   */
  exportFile(
    campaignId: string,
    profileId: string,
    actorId: string,
  ): Promise<{ kind: 'ok'; file: CharacterFile } | CharacterFail>;
  /**
   * A character from a file, as a new draft in the caller's own library. The caller has
   * already checked the file (schema, builder rules, level-ups) and derived its numbers.
   */
  importFile(
    libraryId: string,
    profileId: string,
    file: CharacterFile['character'],
    derived: ImportedNumbers,
    requestId: string,
  ): Promise<{ kind: 'ok'; actorId: string } | CharacterFail>;
  /**
   * Delete a character for good (owner request 2026-11-18): its owner, or the DM side with
   * characters.manage_all. Its tokens stay on the map unlinked; a player who had chosen it
   * has no character chosen; reviews and waivers for it go with it; its sheet PDF is retired.
   */
  remove(
    campaignId: string,
    profileId: string,
    actorId: string,
    expectedVersion: number | null,
    requestId: string,
  ): Promise<{ kind: 'ok'; ownerProfileId: string; wasSelected: boolean } | CharacterFail>;
  /**
   * Owner chooses this as their one character for play in the campaign (§8.0 C, T2.09).
   * Selection alone never makes a character eligible and never changes its status.
   */
  select(
    campaignId: string,
    profileId: string,
    actorId: string,
    requestId: string,
  ): Promise<CharacterResult>;
  /**
   * The chosen character leaves the table (owner request 2026-12-02): the member's choice is
   * cleared; the character, its sheet and its status stay. A player for themself; the DM side
   * (characters.manage_all) for any player. Returns who was affected, to refresh their access.
   */
  leaveTable(
    campaignId: string,
    profileId: string,
    targetProfileId: string,
    requestId: string,
  ): Promise<{ kind: 'ok'; actorId: string | null } | CharacterFail>;
  /** A reviewer decides on a submitted character (§8.0 C/D, T2.11). */
  review(
    campaignId: string,
    profileId: string,
    actorId: string,
    body: ReviewCharacterRequest,
    requestId: string,
  ): Promise<CharacterResult>;
  /** Owner marks the stored sheet ready, or submits it for review (§8.0 C/D, T2.10). */
  submit(
    campaignId: string,
    profileId: string,
    actorId: string,
    expectedVersion: number | null,
    requestId: string,
  ): Promise<CharacterResult>;
}

type Row = {
  id: string;
  campaign_id: string;
  owner_profile_id: string;
  owner_display_name: string;
  name: string;
  level: number | null;
  ability_scores: Record<string, unknown>;
  hp_max: number;
  hp_current: number;
  temp_hp: number;
  armor_class: number | null;
  speed: Record<string, unknown>;
  sheet_data: Record<string, unknown>;
  portrait_asset_id: string | null;
  level_up_to: number | null;
  sheet_pdf_name: string | null;
  sheet_pdf_bytes: string | null;
  sheet_pdf_at: Date | null;
  creation_status: CreationStatus;
  creation_profile: string | null;
  submitted_revision: string | null;
  version: string;
  updated_at: Date;
  is_selected: boolean;
  review_decision: 'approve' | 'request_changes' | 'reject' | null;
  review_note: string | null;
  review_at: Date | null;
};

const COLUMNS = `a.id, a.campaign_id, a.owner_profile_id, p.display_name AS owner_display_name, a.name,
  a.level, a.ability_scores, a.hp_max, a.hp_current, a.temp_hp, a.armor_class, a.speed, a.sheet_data,
  a.portrait_asset_id, a.level_up_to, sp.metadata->>'displayName' AS sheet_pdf_name,
  sp.byte_size::text AS sheet_pdf_bytes, sp.created_at AS sheet_pdf_at, a.creation_status, a.creation_profile, a.submitted_revision::text,
  a.version::text, a.updated_at,
  (m.selected_actor_id IS NOT DISTINCT FROM a.id) AS is_selected,
  r.decision AS review_decision, r.note AS review_note, r.created_at AS review_at`;
const FROM = `FROM actors a
  JOIN profiles p ON p.id = a.owner_profile_id
  LEFT JOIN assets sp ON sp.id = a.sheet_pdf_asset_id AND sp.deleted_at IS NULL
  LEFT JOIN campaign_members m ON m.campaign_id = a.campaign_id AND m.profile_id = a.owner_profile_id
  LEFT JOIN LATERAL (
    SELECT decision, note, created_at FROM character_reviews
     WHERE actor_id = a.id AND campaign_id = a.campaign_id
     ORDER BY created_at DESC, id DESC LIMIT 1) r ON true`;

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const intOrNull = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null);

function toSheet(r: Row, viewer: CampaignAccess): CharacterSheet {
  const sd = obj(r.sheet_data);
  const identity = obj(sd.identity);
  const profile = obj(sd.profile);
  const combat = obj(sd.combat);
  const size = strOrNull(combat.size);
  // Review notes: the owner and reviewers only.
  const seesNote = r.owner_profile_id === viewer.profileId || can(viewer, 'characters.review');
  return {
    id: r.id,
    campaignId: r.campaign_id,
    ownerProfileId: r.owner_profile_id,
    ownerDisplayName: r.owner_display_name,
    name: r.name,
    classLabel: strOrNull(identity.classLabel),
    speciesLabel: strOrNull(identity.speciesLabel),
    backgroundLabel: strOrNull(identity.backgroundLabel),
    level: r.level,
    abilityScores: Object.fromEntries(
      ABILITIES.map((a) => [a, intOrNull(obj(r.ability_scores)[a])]),
    ) as CharacterSheet['abilityScores'],
    hpMax: r.hp_max,
    hpCurrent: r.hp_current,
    tempHp: r.temp_hp,
    armorClass: r.armor_class,
    speed: Object.fromEntries(
      SPEED_MODES.map((m) => [m, intOrNull(obj(r.speed)[m])]),
    ) as CharacterSheet['speed'],
    size:
      (['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const).find(
        (s) => s === size,
      ) ?? null,
    appearance: strOrNull(profile.appearance) ?? '',
    backstory: strOrNull(profile.backstory) ?? '',
    portraitAssetId: r.portrait_asset_id,
    tokenColor: typeof sd.tokenColor === 'string' ? sd.tokenColor : null,
    levelUpTo: r.level_up_to !== null && r.level_up_to > (r.level ?? 1) ? r.level_up_to : null,
    build: (() => {
      const p = CharacterBuildSchema.safeParse(sd.build);
      return p.success ? p.data : null;
    })(),
    resources: (() => {
      const p = CharacterResources.safeParse(sd.resources);
      return p.success ? p.data : EMPTY_RESOURCES;
    })(),
    levels: (() => {
      const p = z.array(LevelEntrySchema).safeParse(sd.levels);
      return p.success ? p.data : [];
    })(),
    sheetPdf:
      r.sheet_pdf_at && r.sheet_pdf_bytes
        ? {
            fileName: r.sheet_pdf_name ?? 'character-sheet.pdf',
            byteSize: Number(r.sheet_pdf_bytes),
            uploadedAt: r.sheet_pdf_at.toISOString(),
          }
        : null,
    status: r.creation_status,
    completenessProfile: r.creation_profile ?? DEFAULT_COMPLETENESS_PROFILE,
    submittedRevision: r.submitted_revision === null ? null : Number(r.submitted_revision),
    version: Number(r.version),
    isSelected: r.is_selected,
    latestReview:
      r.review_decision && r.review_at
        ? {
            decision: r.review_decision,
            note: seesNote && r.review_note ? r.review_note : null,
            createdAt: r.review_at.toISOString(),
          }
        : null,
    updatedAt: r.updated_at.toISOString(),
  };
}

/** What this viewer may see of this character: full, summary, or nothing. */
function project(r: Row, viewer: CampaignAccess): CharacterListEntry | null {
  const full =
    r.owner_profile_id === viewer.profileId ||
    can(viewer, 'characters.manage_all') ||
    can(viewer, 'characters.review'); // a reviewer must see what they review (T2.11)
  if (full) return { view: 'full', sheet: toSheet(r, viewer) };
  if (r.creation_status === 'retired') return null;
  return {
    view: 'summary',
    summary: {
      id: r.id,
      ownerProfileId: r.owner_profile_id,
      ownerDisplayName: r.owner_display_name,
      name: r.name,
      portraitAssetId: r.portrait_asset_id,
      healthBand: healthBand(r.hp_current, r.hp_max),
      tokenColor: (() => {
        const c = obj(r.sheet_data).tokenColor;
        return typeof c === 'string' ? c : null;
      })(),
      classLabel: strOrNull(obj(obj(r.sheet_data).identity).classLabel),
      isSelected: r.is_selected,
      stats: (({ level, speciesLabel, armorClass, speed, abilityScores, build, levels }) => ({
        level,
        speciesLabel,
        armorClass,
        speed,
        abilityScores,
        build,
        levels,
      }))(toSheet(r, viewer)),
    },
  };
}

async function readRow(db: Queryable, campaignId: string, actorId: string, lock = false) {
  const r = await db.query<Row>(
    `SELECT ${COLUMNS} ${FROM}
      WHERE a.id = $1 AND a.campaign_id = $2 AND a.kind = 'pc'
      ${lock ? 'FOR UPDATE OF a' : ''}`,
    [actorId, campaignId],
  );
  return r.rows[0] ?? null;
}

async function inTransaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

class Reject extends Error {
  constructor(public readonly fail: CharacterFail) {
    super(fail.kind);
  }
}

async function audit(
  c: Queryable,
  a: {
    actor: string;
    campaignId: string;
    action: string;
    target: string;
    requestId: string;
    outcome?: 'denied' | 'success';
    metadata?: Record<string, unknown>;
  },
) {
  await c.query(
    `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
     VALUES ($1, $2, $3, 'actor', $4, $5, $6, $7)`,
    [
      a.actor,
      a.campaignId,
      a.action,
      a.target,
      a.outcome ?? 'denied',
      a.requestId,
      JSON.stringify(a.metadata ?? {}),
    ],
  );
}

/** The portrait must be a live PORTRAIT image of the same campaign. */
async function portraitOk(c: Queryable, campaignId: string, assetId: string): Promise<boolean> {
  const r = await c.query(
    `SELECT 1 FROM assets WHERE id = $1 AND campaign_id = $2 AND kind = 'portrait' AND deleted_at IS NULL`,
    [assetId, campaignId],
  );
  return r.rowCount === 1;
}
const badPortrait: CharacterFail = {
  kind: 'invalid',
  details: [{ field: 'portraitAssetId', message: 'Choose a portrait uploaded to this campaign.' }],
};

/** Merge editable fields into the stored columns and `sheet_data` (other keys kept). */
function applyChanges(cur: Row, ch: CharacterFields) {
  const sd = obj(cur.sheet_data);
  const identity = { ...obj(sd.identity) };
  const profile = { ...obj(sd.profile) };
  const combat = { ...obj(sd.combat) };
  if (ch.classLabel !== undefined) identity.classLabel = ch.classLabel || null;
  if (ch.speciesLabel !== undefined) identity.speciesLabel = ch.speciesLabel || null;
  if (ch.backgroundLabel !== undefined) identity.backgroundLabel = ch.backgroundLabel || null;
  if (ch.appearance !== undefined) profile.appearance = ch.appearance;
  if (ch.backstory !== undefined) profile.backstory = ch.backstory;
  if (ch.size !== undefined) combat.size = ch.size;
  return {
    name: ch.name ?? cur.name,
    level: ch.level !== undefined ? ch.level : cur.level,
    abilityScores: { ...obj(cur.ability_scores), ...(ch.abilityScores ?? {}) },
    hpMax: ch.hpMax ?? cur.hp_max,
    hpCurrent: ch.hpCurrent ?? cur.hp_current,
    tempHp: ch.tempHp ?? cur.temp_hp,
    armorClass: ch.armorClass !== undefined ? ch.armorClass : cur.armor_class,
    speed: { ...obj(cur.speed), ...(ch.speed ?? {}) },
    sheetData: { ...sd, identity, profile, combat },
    portraitAssetId: ch.portraitAssetId !== undefined ? ch.portraitAssetId : cur.portrait_asset_id,
  };
}

const ROUTE_KEY = 'POST /api/campaigns/:campaignId/actors';
const OWNER_LOCKED: Partial<Record<CreationStatus, string>> = {
  pending_review:
    'This character is waiting for the DM’s review. You can edit it again after that.',
  rejected: 'The DM rejected this character. It can no longer be edited.',
  retired: 'This character is retired and can no longer be edited.',
};

export function createCharacterStore(pool: pg.Pool): CharacterStore {
  return {
    async list(campaignId, access) {
      const r = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          WHERE a.campaign_id = $1 AND a.kind = 'pc'
          ORDER BY lower(p.display_name), lower(a.name), a.id
          LIMIT 500`,
        [campaignId],
      );
      return r.rows.flatMap((row) => project(row, access) ?? []);
    },

    async get(campaignId, access, actorId) {
      const row = await readRow(pool, campaignId, actorId);
      const entry = row && project(row, access);
      return entry ? { kind: 'ok', entry, version: Number(row.version) } : { kind: 'not_found' };
    },

    async create(campaignId, profileId, body, idemKey, requestId) {
      return inTransaction(pool, async (c): Promise<CreateCharacterResult> => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' };
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before adding characters.',
          };
        }
        const settings = sanitizeCampaignSettings(
          (
            await c.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
              campaignId,
            ])
          ).rows[0]?.settings,
        ).characters;
        const dm = can(a, 'characters.manage_all');
        if (a.role === 'spectator' || (!dm && a.role === 'player' && !settings.creationAllowed)) {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.create',
            target: campaignId,
            requestId,
          });
          return { kind: 'forbidden', message: 'You cannot create characters in this campaign.' };
        }

        // Idempotency (ADR-034): same key + same body → the same character.
        const requestHash = createHash('sha256')
          .update(canonicalJson({ campaignId, ...body }))
          .digest('hex');
        await c.query(
          `DELETE FROM http_idempotency_keys WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3 AND expires_at < now()`,
          [profileId, ROUTE_KEY, idemKey],
        );
        const claim = await c.query<{ id: string }>(
          `INSERT INTO http_idempotency_keys (profile_id, route_key, idempotency_key, request_hash, status)
           VALUES ($1, $2, $3, $4, 'in_progress')
           ON CONFLICT ON CONSTRAINT http_idempotency_keys_scope_unique DO NOTHING RETURNING id`,
          [profileId, ROUTE_KEY, idemKey, requestHash],
        );
        const keyId = claim.rows[0]?.id;
        if (!keyId) {
          const prev = (
            await c.query<{
              request_hash: string;
              status: string;
              response_json: { actorId?: string } | null;
            }>(
              `SELECT request_hash, status, response_json FROM http_idempotency_keys
                WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3`,
              [profileId, ROUTE_KEY, idemKey],
            )
          ).rows[0];
          if (!prev) return { kind: 'in_progress' };
          if (prev.request_hash !== requestHash) return { kind: 'key_reused' };
          const id = prev.response_json?.actorId;
          if (prev.status !== 'completed' || !id) return { kind: 'in_progress' };
          const row = await readRow(c, campaignId, id);
          return row ? { kind: 'ok', sheet: toSheet(row, a), replay: true } : { kind: 'not_found' };
        }

        if (!settings.allowMultiplePlayerCharacters) {
          // Serialize this player's creates (T2.21): the campaign lock above is shared, so
          // without this two tabs could both see "no character yet" and both insert. Read
          // committed gives the count below a fresh snapshot once the lock is ours.
          await c.query(
            `SELECT 1 FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2 FOR UPDATE`,
            [campaignId, profileId],
          );
          const has = await c.query(
            `SELECT 1 FROM actors WHERE campaign_id = $1 AND owner_profile_id = $2 AND kind = 'pc'
                AND creation_status <> 'retired' LIMIT 1`,
            [campaignId, profileId],
          );
          if (has.rowCount) {
            throw new Reject({
              kind: 'invalid_state',
              message: 'This campaign allows one character per player, and you already have one.',
            });
          }
        }
        if (body.portraitAssetId && !(await portraitOk(c, campaignId, body.portraitAssetId))) {
          throw new Reject(badPortrait);
        }
        const empty = {
          id: '',
          campaign_id: campaignId,
          owner_profile_id: profileId,
          owner_display_name: '',
          name: body.name,
          level: null,
          ability_scores: {},
          hp_max: 1,
          hp_current: 1,
          temp_hp: 0,
          armor_class: null,
          speed: {},
          sheet_data: {},
          portrait_asset_id: null,
          level_up_to: null,
          sheet_pdf_name: null,
          sheet_pdf_bytes: null,
          sheet_pdf_at: null,
          creation_status: 'draft',
          creation_profile: null,
          submitted_revision: null,
          version: '0',
          updated_at: new Date(),
          is_selected: false,
          review_decision: null,
          review_note: null,
          review_at: null,
        } satisfies Row;
        const v = applyChanges(empty, body);
        if (v.hpCurrent > v.hpMax) {
          throw new Reject({
            kind: 'invalid',
            details: [
              { field: 'hpCurrent', message: 'Current HP cannot be more than maximum HP.' },
            ],
          });
        }
        const ins = await c.query<{ id: string }>(
          `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, level, ability_scores, hp_max, hp_current,
                               temp_hp, armor_class, speed, sheet_data, portrait_asset_id, creation_status, creation_profile)
           VALUES ($1, $2, 'pc', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'draft', $13) RETURNING id`,
          [
            campaignId,
            profileId,
            v.name,
            v.level,
            JSON.stringify(v.abilityScores),
            v.hpMax,
            v.hpCurrent,
            v.tempHp,
            v.armorClass,
            JSON.stringify(v.speed),
            JSON.stringify(v.sheetData),
            v.portraitAssetId,
            settings.completenessProfile, // the campaign's readiness rule (T2.08)
          ],
        );
        const id = ins.rows[0]?.id ?? '';
        await c.query(
          `UPDATE http_idempotency_keys SET status = 'completed', response_status = 201, response_json = $2 WHERE id = $1`,
          [keyId, JSON.stringify({ actorId: id })],
        );
        const row = await readRow(c, campaignId, id);
        if (!row) throw new Error('created character not readable');
        return { kind: 'ok', sheet: toSheet(row, a), replay: false };
      }).catch((err: unknown) => {
        if (err instanceof Reject) return err.fail; // rolls back the idempotency claim too
        throw err;
      });
    },

    async update(
      campaignId,
      profileId,
      actorId,
      expectedVersion,
      changes,
      requestId,
      extraSheetData,
    ) {
      return inTransaction(pool, async (c): Promise<CharacterResult> => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' };
        const cur = await readRow(c, campaignId, actorId, true);
        if (!cur) return { kind: 'not_found' };
        const owner = cur.owner_profile_id === profileId;
        const manager = can(a, 'characters.manage_all');
        if (!owner && !manager) {
          if (cur.creation_status === 'retired') return { kind: 'not_found' }; // not visible to them
          // Visible as a summary, so existence is not secret: refuse plainly, and audit.
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.update',
            target: actorId,
            requestId,
          });
          return { kind: 'forbidden', message: 'You can only edit your own character.' };
        }
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before editing characters.',
          };
        }
        if (expectedVersion === null) return { kind: 'precondition_required' };
        if (Number(cur.version) !== expectedVersion) return { kind: 'stale' };
        const locked = OWNER_LOCKED[cur.creation_status];
        if (locked && !manager) return { kind: 'invalid_state', message: locked };
        if (
          changes.portraitAssetId &&
          !(await portraitOk(c, campaignId, changes.portraitAssetId))
        ) {
          return badPortrait;
        }
        const v = applyChanges(cur, changes);
        if (extraSheetData) v.sheetData = { ...v.sheetData, ...extraSheetData };
        if (v.hpCurrent > v.hpMax) {
          return {
            kind: 'invalid',
            details: [
              { field: 'hpCurrent', message: 'Current HP cannot be more than maximum HP.' },
            ],
          };
        }

        // Re-review after a major edit (§8.0 D): a REQUIRED field changed on an eligible PC.
        let status = cur.creation_status;
        if (status === 'ready' || status === 'approved') {
          const settings = sanitizeCampaignSettings(
            (
              await c.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
                campaignId,
              ])
            ).rows[0]?.settings,
          ).characters;
          if (settings.requireReviewAfterMajorEdit) {
            const profileName = cur.creation_profile ?? DEFAULT_COMPLETENESS_PROFILE;
            const before = toSheet(cur, a);
            const after = { ...before, ...pick(v) };
            const required = new Set(
              missingFields(profileName, {
                name: '',
                classLabel: null,
                level: null,
                abilityScores: {} as CharacterSheet['abilityScores'],
                armorClass: null,
                speed: {} as CharacterSheet['speed'],
              }),
            );
            if (changedRequired(before, after, required)) status = 'draft';
          }
        }

        // A manager edit while a review is open (owners are locked out then) becomes part of
        // what is under review (T2.21): the submitted revision moves with it, so a reviewer
        // still holding the old revision is refused instead of approving unseen content.
        await c.query(
          `UPDATE actors SET name = $3, level = $4, ability_scores = $5, hp_max = $6, hp_current = $7, temp_hp = $8,
                  armor_class = $9, speed = $10, sheet_data = $11, portrait_asset_id = $12, creation_status = $13,
                  submitted_revision = CASE WHEN $13 = 'pending_review' THEN version + 1
                                            ELSE submitted_revision END,
                  version = version + 1, updated_at = now()
            WHERE id = $1 AND campaign_id = $2`,
          [
            actorId,
            campaignId,
            v.name,
            v.level,
            JSON.stringify(v.abilityScores),
            v.hpMax,
            v.hpCurrent,
            v.tempHp,
            v.armorClass,
            JSON.stringify(v.speed),
            JSON.stringify(v.sheetData),
            v.portraitAssetId,
            status,
          ],
        );
        const row = await readRow(c, campaignId, actorId);
        if (!row) throw new Error('updated character not readable');
        return {
          kind: 'ok',
          entry: { view: 'full', sheet: toSheet(row, a) },
          version: Number(row.version),
          statusChanged: status !== cur.creation_status,
        };
      });
    },

    async submit(campaignId, profileId, actorId, expectedVersion, requestId) {
      return inTransaction(pool, async (c): Promise<CharacterResult> => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' };
        const cur = await readRow(c, campaignId, actorId, true);
        if (!cur) return { kind: 'not_found' };
        if (cur.owner_profile_id !== profileId) {
          // Only the owner submits. Others who cannot even see it get 404.
          if (cur.creation_status === 'retired' && !can(a, 'characters.manage_all')) {
            return { kind: 'not_found' };
          }
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.submit',
            target: actorId,
            requestId,
          });
          return { kind: 'forbidden', message: 'Only the character’s player can submit it.' };
        }
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before submitting characters.',
          };
        }
        if (expectedVersion === null) return { kind: 'precondition_required' };
        if (Number(cur.version) !== expectedVersion) return { kind: 'stale' };
        if (cur.creation_status !== 'draft' && cur.creation_status !== 'changes_requested') {
          return {
            kind: 'invalid_state',
            message:
              cur.creation_status === 'pending_review'
                ? 'This character is already waiting for the DM’s review.'
                : cur.creation_status === 'ready' || cur.creation_status === 'approved'
                  ? 'This character is already ready to play.'
                  : 'This character cannot be submitted.',
          };
        }
        // Validate the STORED row against the campaign's CURRENT readiness rule, which is
        // copied onto the character (§8.0 E): a rule changed since creation applies now.
        const settings = sanitizeCampaignSettings(
          (
            await c.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
              campaignId,
            ])
          ).rows[0]?.settings,
        ).characters;
        const profileName = settings.completenessProfile;
        const missing = missingFields(profileName, toSheet(cur, a));
        if (missing.length > 0) {
          return {
            kind: 'invalid',
            details: missing.map((field) => ({ field, message: 'This is required.' })),
          };
        }
        const next: CreationStatus = settings.approvalRequired ? 'pending_review' : 'ready';
        // The submitted revision is the version this transition produces: any later edit
        // moves past it, so a review can tell it is looking at exactly what was submitted.
        await c.query(
          `UPDATE actors SET creation_status = $3, creation_profile = $4, version = version + 1,
                  submitted_revision = version + 1, updated_at = now()
            WHERE id = $1 AND campaign_id = $2`,
          [actorId, campaignId, next, profileName],
        );
        await audit(c, {
          actor: profileId,
          campaignId,
          action: 'character.submit',
          target: actorId,
          requestId,
          outcome: 'success',
          metadata: { from: cur.creation_status, to: next, profile: profileName },
        });
        const row = await readRow(c, campaignId, actorId);
        if (!row) throw new Error('submitted character not readable');
        return {
          kind: 'ok',
          entry: { view: 'full', sheet: toSheet(row, a) },
          version: Number(row.version),
        };
      });
    },

    async importFrom(campaignId, profileId, sourceActorId, requestId) {
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' as const };
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state' as const,
            message: 'Unarchive the campaign before adding characters.',
          };
        }
        const settings = sanitizeCampaignSettings(
          (
            await c.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
              campaignId,
            ])
          ).rows[0]?.settings,
        ).characters;
        const dm = can(a, 'characters.manage_all');
        if (a.role === 'spectator' || (!dm && a.role === 'player' && !settings.creationAllowed)) {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.import',
            target: sourceActorId,
            requestId,
            outcome: 'denied',
          });
          return {
            kind: 'forbidden' as const,
            message: 'You cannot add characters in this campaign.',
          };
        }
        // Only MY OWN player character, from a different, not-deleted campaign.
        const src = (
          await c.query<{
            name: string;
            level: number | null;
            ability_scores: unknown;
            hp_max: number;
            temp_hp: number;
            armor_class: number | null;
            speed: unknown;
            sheet_data: Record<string, unknown>;
            campaign_name: string;
          }>(
            `SELECT a.name, a.level, a.ability_scores, a.hp_max, a.temp_hp, a.armor_class, a.speed,
                    a.sheet_data, c.name AS campaign_name
               FROM actors a JOIN campaigns c ON c.id = a.campaign_id AND c.deleted_at IS NULL
              WHERE a.id = $1 AND a.owner_profile_id = $2 AND a.kind = 'pc' AND a.campaign_id <> $3`,
            [sourceActorId, profileId, campaignId],
          )
        ).rows[0];
        if (!src) return { kind: 'not_found' as const };
        const sheetData = {
          ...src.sheet_data,
          importedFrom: { campaignName: src.campaign_name, at: new Date().toISOString() },
        };
        const ins = await c.query<{ id: string }>(
          `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, level, ability_scores, hp_max, hp_current,
                               temp_hp, armor_class, speed, sheet_data, creation_status, creation_profile)
           VALUES ($1, $2, 'pc', $3, $4, $5, $6, $6, 0, $7, $8, $9, 'draft', $10) RETURNING id`,
          [
            campaignId,
            profileId,
            src.name,
            src.level,
            JSON.stringify(src.ability_scores),
            src.hp_max,
            src.armor_class,
            JSON.stringify(src.speed),
            JSON.stringify(sheetData),
            settings.completenessProfile,
          ],
        );
        const actorId = ins.rows[0]?.id;
        if (!actorId) throw new Error('import insert returned nothing');
        await audit(c, {
          actor: profileId,
          campaignId,
          action: 'character.import',
          target: actorId,
          requestId,
        });
        return { kind: 'ok' as const, actorId };
      });
    },

    async exportFile(campaignId, profileId, actorId) {
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, campaignId, profileId);
        if (!a) return { kind: 'not_found' as const };
        const row = await readRow(c, campaignId, actorId);
        if (!row) return { kind: 'not_found' as const };
        if (row.owner_profile_id !== profileId && !can(a, 'characters.manage_all')) {
          return { kind: 'not_found' as const };
        }
        const sheet = toSheet(row, a);
        const sd = obj(row.sheet_data);
        const build = CharacterBuildSchema.safeParse(sd.build);
        const levels = LevelEntrySchema.array().safeParse(sd.levels ?? []);
        const items = await c.query<{
          name: string;
          kind: BackpackItemFields['kind'];
          quantity: number;
          weight_lb: string | null;
          value_cp: string | null;
          equipped: boolean;
          attuned: boolean;
          notes: string;
        }>(
          `SELECT name, kind, quantity, weight_lb::text, value_cp::text, equipped, attuned, notes
             FROM actor_items WHERE actor_id = $1 ORDER BY sort_order, created_at LIMIT 300`,
          [actorId],
        );
        const purse = (
          await c.query<{ cp: string; sp: string; ep: string; gp: string; pp: string }>(
            `SELECT cp::text, sp::text, ep::text, gp::text, pp::text FROM actor_purses WHERE actor_id = $1`,
            [actorId],
          )
        ).rows[0];
        const file: CharacterFile = {
          format: CHARACTER_FILE_FORMAT,
          version: 1,
          exportedAt: new Date().toISOString(),
          character: {
            fields: {
              name: sheet.name,
              classLabel: sheet.classLabel,
              speciesLabel: sheet.speciesLabel,
              backgroundLabel: sheet.backgroundLabel,
              level: sheet.level,
              abilityScores: sheet.abilityScores,
              hpMax: sheet.hpMax,
              armorClass: sheet.armorClass,
              speed: sheet.speed,
              size: sheet.size,
              appearance: sheet.appearance,
              backstory: sheet.backstory,
            },
            ...(build.success ? { build: build.data } : {}),
            ...(build.success && levels.success && levels.data.length > 0
              ? { levels: levels.data }
              : {}),
            items: items.rows.map((i) => ({
              name: i.name,
              kind: i.kind,
              quantity: i.quantity,
              weightLb: i.weight_lb === null ? null : Number(i.weight_lb),
              valueCp: i.value_cp === null ? null : Number(i.value_cp),
              equipped: i.equipped,
              attuned: i.attuned,
              notes: i.notes,
            })),
            ...(purse
              ? {
                  coins: {
                    cp: Number(purse.cp),
                    sp: Number(purse.sp),
                    ep: Number(purse.ep),
                    gp: Number(purse.gp),
                    pp: Number(purse.pp),
                  },
                }
              : {}),
          },
        };
        return { kind: 'ok' as const, file };
      });
    },

    async importFile(libraryId, profileId, file, n, requestId) {
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, libraryId, profileId, 'share');
        if (!a || !a.isOwner) return { kind: 'not_found' as const };
        const settings = sanitizeCampaignSettings(
          (
            await c.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
              libraryId,
            ])
          ).rows[0]?.settings,
        ).characters;
        const f = file.fields;
        const sheetData: Record<string, unknown> = {
          identity: {
            classLabel: f.classLabel || null,
            speciesLabel: f.speciesLabel || null,
            backgroundLabel: f.backgroundLabel || null,
          },
          profile: { appearance: f.appearance ?? '', backstory: f.backstory ?? '' },
          combat: { size: f.size ?? null },
          ...(file.build ? { build: file.build } : {}),
          ...(file.build && file.levels ? { levels: file.levels } : {}),
          importedFrom: { file: true, at: new Date().toISOString() },
        };
        const ins = await c.query<{ id: string }>(
          `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, level, ability_scores, hp_max, hp_current,
                               temp_hp, armor_class, speed, sheet_data, creation_status, creation_profile)
           VALUES ($1, $2, 'pc', $3, $4, $5, $6, $6, 0, $7, $8, $9, 'draft', $10) RETURNING id`,
          [
            libraryId,
            profileId,
            f.name,
            n.level,
            JSON.stringify(n.abilityScores),
            n.hpMax,
            n.armorClass,
            JSON.stringify(n.speed),
            JSON.stringify(sheetData),
            settings.completenessProfile,
          ],
        );
        const actorId = ins.rows[0]?.id;
        if (!actorId) throw new Error('import insert returned nothing');
        // A file with a backpack replaces the builder's starting gear (seeded = done).
        if (file.items || file.coins) {
          let order = 0;
          for (const i of file.items ?? []) {
            await c.query(
              `INSERT INTO actor_items (campaign_id, actor_id, name, kind, quantity, weight_lb, value_cp,
                                        equipped, attuned, notes, sort_order)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
              [
                libraryId,
                actorId,
                i.name,
                i.kind,
                i.quantity,
                i.weightLb,
                i.valueCp,
                i.equipped,
                i.attuned,
                i.notes,
                order++,
              ],
            );
          }
          const coins = file.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
          await c.query(
            `INSERT INTO actor_purses (actor_id, campaign_id, cp, sp, ep, gp, pp, seeded_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
            [actorId, libraryId, coins.cp, coins.sp, coins.ep, coins.gp, coins.pp],
          );
        }
        await audit(c, {
          actor: profileId,
          campaignId: libraryId,
          action: 'character.import_file',
          target: actorId,
          requestId,
          outcome: 'success',
        });
        return { kind: 'ok' as const, actorId };
      });
    },

    async remove(campaignId, profileId, actorId, expectedVersion, requestId) {
      if (expectedVersion === null) return { kind: 'precondition_required' };
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' as const };
        const cur = await readRow(c, campaignId, actorId, true);
        if (!cur) return { kind: 'not_found' as const };
        const owner = cur.owner_profile_id === profileId;
        if (!owner && !can(a, 'characters.manage_all')) {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.delete',
            target: actorId,
            requestId,
            outcome: 'denied',
          });
          return { kind: 'forbidden' as const, message: 'You can only delete your own character.' };
        }
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state' as const,
            message: 'Unarchive the campaign before deleting characters.',
          };
        }
        if (Number(cur.version) !== expectedVersion) return { kind: 'stale' as const };
        // The DM removing someone else's character: the player keeps it in their library.
        if (!owner && cur.owner_profile_id) {
          await saveCharactersToLibraries(c, campaignId, 'deleted_by_dm', { actorId });
        }
        const sel = await c.query(
          `UPDATE campaign_members SET selected_actor_id = NULL
            WHERE campaign_id = $1 AND selected_actor_id = $2`,
          [campaignId, actorId],
        );
        await c.query(
          `UPDATE tokens SET actor_id = NULL WHERE campaign_id = $1 AND actor_id = $2`,
          [campaignId, actorId],
        );
        await c.query(
          `UPDATE actors SET parent_actor_id = NULL WHERE campaign_id = $1 AND parent_actor_id = $2`,
          [campaignId, actorId],
        );
        await c.query(`DELETE FROM character_reviews WHERE campaign_id = $1 AND actor_id = $2`, [
          campaignId,
          actorId,
        ]);
        await c.query(`DELETE FROM character_waivers WHERE campaign_id = $1 AND actor_id = $2`, [
          campaignId,
          actorId,
        ]);
        await c.query(
          `UPDATE assets SET deleted_at = now()
            WHERE id = (SELECT sheet_pdf_asset_id FROM actors WHERE id = $1) AND deleted_at IS NULL`,
          [actorId],
        );
        await c.query(`DELETE FROM actors WHERE id = $1 AND campaign_id = $2`, [
          actorId,
          campaignId,
        ]);
        await audit(c, {
          actor: profileId,
          campaignId,
          action: 'character.delete',
          target: actorId,
          requestId,
        });
        return {
          kind: 'ok' as const,
          ownerProfileId: cur.owner_profile_id,
          wasSelected: (sel.rowCount ?? 0) > 0,
        };
      });
    },

    async select(campaignId, profileId, actorId, requestId) {
      return inTransaction(pool, async (c): Promise<CharacterResult> => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' };
        // Serialize selections by this person in this campaign (two tabs choosing at once).
        const member = (
          await c.query<{ selected: string | null }>(
            `SELECT selected_actor_id AS selected FROM campaign_members
              WHERE campaign_id = $1 AND profile_id = $2 AND is_active FOR UPDATE`,
            [campaignId, profileId],
          )
        ).rows[0];
        const cur = await readRow(c, campaignId, actorId, true);
        if (!cur) return { kind: 'not_found' };
        if (cur.owner_profile_id !== profileId) {
          if (cur.creation_status === 'retired' && !can(a, 'characters.manage_all')) {
            return { kind: 'not_found' };
          }
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.select',
            target: actorId,
            requestId,
          });
          return { kind: 'forbidden', message: 'You can only choose your own character.' };
        }
        if (!member) return { kind: 'not_found' }; // no active membership row to hold the choice
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before choosing characters.',
          };
        }
        if (cur.creation_status === 'rejected' || cur.creation_status === 'retired') {
          return {
            kind: 'invalid_state',
            message:
              cur.creation_status === 'rejected'
                ? 'The DM rejected this character, so it cannot be played.'
                : 'This character is retired, so it cannot be played.',
          };
        }
        if (member.selected !== actorId) {
          await c.query(
            `UPDATE campaign_members SET selected_actor_id = $3
              WHERE campaign_id = $1 AND profile_id = $2`,
            [campaignId, profileId, actorId],
          );
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.select',
            target: actorId,
            requestId,
            outcome: 'success',
            metadata: { previous: member.selected },
          });
        }
        const row = await readRow(c, campaignId, actorId);
        if (!row) throw new Error('selected character not readable');
        return {
          kind: 'ok',
          entry: { view: 'full', sheet: toSheet(row, a) },
          version: Number(row.version),
        };
      });
    },

    async leaveTable(campaignId, profileId, targetProfileId, requestId) {
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' as const };
        const self = targetProfileId === profileId;
        if (!self && !can(a, 'characters.manage_all')) {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.leave_table',
            target: targetProfileId,
            requestId,
          });
          return {
            kind: 'forbidden' as const,
            message: 'Only the DM can send another player’s character away.',
          };
        }
        const member = (
          await c.query<{ selected: string | null }>(
            `SELECT selected_actor_id AS selected FROM campaign_members
              WHERE campaign_id = $1 AND profile_id = $2 AND is_active FOR UPDATE`,
            [campaignId, targetProfileId],
          )
        ).rows[0];
        if (!member) return { kind: 'not_found' as const };
        if (member.selected !== null) {
          await c.query(
            `UPDATE campaign_members SET selected_actor_id = NULL
              WHERE campaign_id = $1 AND profile_id = $2`,
            [campaignId, targetProfileId],
          );
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.leave_table',
            target: member.selected,
            requestId,
            outcome: 'success',
            metadata: { player: targetProfileId },
          });
        }
        return { kind: 'ok' as const, actorId: member.selected };
      });
    },

    async review(campaignId, profileId, actorId, body, requestId) {
      return inTransaction(pool, async (c): Promise<CharacterResult> => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a) return { kind: 'not_found' };
        const cur = await readRow(c, campaignId, actorId, true);
        if (!cur) return { kind: 'not_found' };
        const deny = async (message: string): Promise<CharacterFail> => {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'character.review',
            target: actorId,
            requestId,
          });
          return { kind: 'forbidden', message };
        };
        if (!can(a, 'characters.review')) {
          if (cur.creation_status === 'retired' && !can(a, 'characters.manage_all')) {
            return { kind: 'not_found' };
          }
          return deny('You cannot review characters in this campaign.');
        }
        // A co-DM never approves their own character; the campaign owner may (they are the DM).
        if (cur.owner_profile_id === profileId && !a.isOwner) {
          return deny('Someone else must review your own character.');
        }
        if (a.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before reviewing characters.',
          };
        }
        if (cur.creation_status !== 'pending_review') {
          return { kind: 'invalid_state', message: 'This character is not waiting for a review.' };
        }
        if (cur.submitted_revision === null || Number(cur.submitted_revision) !== body.revision) {
          return {
            kind: 'invalid_state',
            message: 'This character changed since it was submitted. Reload and review it again.',
          };
        }
        const next: CreationStatus =
          body.decision === 'approve'
            ? 'approved'
            : body.decision === 'request_changes'
              ? 'changes_requested'
              : 'rejected';
        // Append-only history: one row per decision, tied to the exact revision reviewed.
        await c.query(
          `INSERT INTO character_reviews (campaign_id, actor_id, actor_revision, decision, reviewer_profile_id, note)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [campaignId, actorId, body.revision, body.decision, profileId, body.note ?? ''],
        );
        await c.query(
          `UPDATE actors SET creation_status = $3, version = version + 1, updated_at = now()
            WHERE id = $1 AND campaign_id = $2`,
          [actorId, campaignId, next],
        );
        await audit(c, {
          actor: profileId,
          campaignId,
          action: 'character.review',
          target: actorId,
          requestId,
          outcome: 'success',
          metadata: { decision: body.decision, revision: body.revision, to: next },
        });
        const row = await readRow(c, campaignId, actorId);
        if (!row) throw new Error('reviewed character not readable');
        return {
          kind: 'ok',
          entry: { view: 'full', sheet: toSheet(row, a) },
          version: Number(row.version),
        };
      });
    },
  };
}

function pick(v: ReturnType<typeof applyChanges>) {
  const identity = obj(v.sheetData.identity);
  return {
    name: v.name,
    classLabel: strOrNull(identity.classLabel),
    level: v.level,
    abilityScores: Object.fromEntries(ABILITIES.map((x) => [x, intOrNull(v.abilityScores[x])])),
    armorClass: v.armorClass,
    speed: Object.fromEntries(SPEED_MODES.map((m) => [m, intOrNull(v.speed[m])])),
  };
}

/** Did any field the profile requires change? (`required` holds its field paths.) */
function changedRequired(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  required: Set<string>,
): boolean {
  const at = (o: Record<string, unknown>, path: string) => {
    const [top = '', sub] = path.split('.');
    const v = o[top];
    return sub === undefined ? v : (v as Record<string, unknown> | null)?.[sub];
  };
  for (const f of required) if (at(before, f) !== at(after, f)) return true;
  return false;
}
