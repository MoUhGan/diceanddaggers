import type { Readable } from 'node:stream';
import {
  ASSET_READ_TTL_SECONDS,
  CAMPAIGN_STORAGE_QUOTA_BYTES,
  displayFileName,
  MAX_PENDING_UPLOADS,
  MAX_UPLOAD_BYTES,
  PDF_MIME_TYPE,
  UPLOAD_INTENT_TTL_MINUTES,
  UPLOAD_URL_TTL_SECONDS,
  type AssetSummary,
  type ImageMimeType,
  type UploadIntentBody,
  type UploadKind,
} from '@vtt/shared';
import type pg from 'pg';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { loadCampaignAccess } from '../security/campaign-access.js';
import { newObjectKey, type PrivateAssetStore } from './private-asset-store.js';
import { verifyImageUpload, verifyPdfUpload } from './verify-upload.js';

/**
 * Private uploads and reads (T2.25; API_CONTRACTS.md §7, ASSET_STORAGE.md §6–§8,
 * ADR-043). The storage adapter only moves bytes; THIS service decides who may do what:
 *
 * - upload: `assets.manage` (owner, or co-DM with scene.manage), live non-archived campaign,
 *   pending-upload and campaign-storage quotas (serialized per campaign);
 * - confirm: only the person who created the intent; the stored bytes are verified
 *   (`verifyImageUpload`); failures delete the object and mark the intent `failed`;
 *   success writes exactly one `assets` row (a retried confirm returns the same asset);
 * - read: managers may read any campaign image; everyone else only an image that is the
 *   background of the campaign's ACTIVE scene (token images join in T2.34). Knowing an
 *   id is never enough.
 */

type Fail = { kind: 'not_found' } | { kind: 'invalid_state'; message: string };

export type IntentResult =
  | { kind: 'ok'; uploadId: string; url: string; headers: Record<string, string>; expiresAt: Date }
  | { kind: 'key_reused' }
  | { kind: 'already_confirmed' }
  | { kind: 'quota'; message: string }
  | Fail;

export type ConfirmResult =
  | { kind: 'ok'; asset: AssetSummary; replay: boolean }
  | { kind: 'rejected'; message: string }
  | Fail;

export type AccessResult = { kind: 'ok'; url: string; expiresAt: Date } | { kind: 'not_found' };
export type DeleteResult = { kind: 'ok' } | { kind: 'in_use' } | Fail;

export interface AssetService {
  createIntent(
    campaignId: string,
    access: CampaignAccess,
    body: UploadIntentBody,
    idempotencyKey: string,
  ): Promise<IntentResult>;
  confirm(campaignId: string, access: CampaignAccess, uploadId: string): Promise<ConfirmResult>;
  list(campaignId: string, access: CampaignAccess, kind?: string): Promise<AssetSummary[]>;
  access(campaignId: string, profileId: string, assetId: string): Promise<AccessResult>;
  softDelete(campaignId: string, access: CampaignAccess, assetId: string): Promise<DeleteResult>;
  /** A short-lived link to a character's sheet PDF: full-sheet viewers only. */
  sheetPdfAccess(campaignId: string, profileId: string, actorId: string): Promise<AccessResult>;
  /** Detach (and retire) a character's sheet PDF: its owner or a full character manager. */
  removeSheetPdf(
    campaignId: string,
    profileId: string,
    actorId: string,
  ): Promise<{ kind: 'ok' } | { kind: 'not_found' }>;
}

type AssetRow = {
  id: string;
  kind: AssetSummary['kind'];
  mime_type: string;
  byte_size: string;
  image_width: number | null;
  image_height: number | null;
  metadata: { displayName?: unknown } | null;
  created_at: Date;
};

const ASSET_COLUMNS = `a.id, a.kind, a.mime_type, a.byte_size::text AS byte_size, a.image_width,
  a.image_height, a.metadata, a.created_at`;

export const toAssetSummary = (r: AssetRow): AssetSummary => ({
  id: r.id,
  kind: r.kind,
  mimeType: r.mime_type,
  byteSize: Number(r.byte_size),
  width: r.image_width,
  height: r.image_height,
  displayName: typeof r.metadata?.displayName === 'string' ? r.metadata.displayName : null,
  createdAt: r.created_at.toISOString(),
});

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

/** Read an object into memory, refusing anything larger than `limit` bytes. */
async function readBounded(stream: Readable, limit: number): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += b.byteLength;
    if (total > limit) {
      stream.destroy();
      return null;
    }
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

const archivedMessage = 'Unarchive the campaign before uploading.';

/**
 * May this person attach a sheet PDF to this player character? Its owner (still an active
 * member, character not retired or rejected), or anyone who may edit every character.
 */
export async function maySetSheetPdf(
  db: pg.PoolClient | pg.Pool,
  campaignId: string,
  who: CampaignAccess,
  actorId: string,
): Promise<boolean> {
  const a = (
    await db.query<{ owner_profile_id: string | null; creation_status: string }>(
      `SELECT owner_profile_id, creation_status FROM actors
        WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
      [actorId, campaignId],
    )
  ).rows[0];
  if (!a) return false;
  if (can(who, 'characters.manage_all')) return true;
  return (
    a.owner_profile_id === who.profileId &&
    who.role !== 'spectator' &&
    a.creation_status !== 'retired' &&
    a.creation_status !== 'rejected'
  );
}

export function createAssetService(
  pool: pg.Pool,
  store: PrivateAssetStore,
  bucket: string,
): AssetService {
  return {
    async createIntent(campaignId, access, body, idempotencyKey) {
      const displayName = displayFileName(body.fileName);
      const intendedUse = { ...body.intendedUse, displayName };
      return inTransaction(pool, async (c): Promise<IntentResult> => {
        // Serialize this campaign's quota checks.
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('asset-quota:' || $1, 0))`, [
          campaignId,
        ]);
        const fresh = await loadCampaignAccess(c, campaignId, access.profileId, 'share');
        if (!fresh) return { kind: 'not_found' };
        if (
          body.intendedUse.type === 'characterSheet' ||
          body.intendedUse.type === 'characterPortrait'
        ) {
          // The character's owner, or a DM/co-DM who may edit every character.
          if (!(await maySetSheetPdf(c, campaignId, fresh, body.intendedUse.actorId))) {
            return { kind: 'not_found' };
          }
        } else if (!can(fresh, 'assets.manage')) {
          return { kind: 'not_found' };
        }
        if (fresh.status === 'archived') return { kind: 'invalid_state', message: archivedMessage };

        // Idempotency: the same key + same request returns the same pending upload with a
        // NEW short-lived URL (the URL is a bearer capability and is never stored).
        const prior = await c.query<{
          id: string;
          kind: string;
          declared_mime_type: string;
          declared_byte_size: string;
          declared_sha256: string | null;
          intended_use: { type?: string };
          object_key: string;
          status: string;
          expires_at: Date;
        }>(
          `SELECT id, kind, declared_mime_type, declared_byte_size::text AS declared_byte_size, declared_sha256,
                  intended_use, object_key, status, expires_at
             FROM asset_upload_intents
            WHERE created_by_profile_id = $1 AND idempotency_key = $2 FOR UPDATE`,
          [access.profileId, idempotencyKey],
        );
        const p = prior.rows[0];
        if (p) {
          const same =
            p.kind === body.kind &&
            p.declared_mime_type === body.mimeType &&
            Number(p.declared_byte_size) === body.byteSize &&
            (p.declared_sha256 ?? null) === (body.sha256 ?? null) &&
            p.intended_use.type === body.intendedUse.type;
          if (!same) return { kind: 'key_reused' };
          if (p.status === 'confirmed') return { kind: 'already_confirmed' };
          if (p.status !== 'pending' || p.expires_at.getTime() <= Date.now()) {
            return { kind: 'invalid_state', message: 'This upload expired. Start a new one.' };
          }
          const u = await store.createUploadUrl({
            objectKey: p.object_key,
            contentType: body.mimeType,
            expiresSeconds: UPLOAD_URL_TTL_SECONDS,
          });
          return {
            kind: 'ok',
            uploadId: p.id,
            url: u.url,
            headers: u.headers,
            expiresAt: u.expiresAt,
          };
        }

        const pending = await c.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM asset_upload_intents
            WHERE campaign_id = $1 AND created_by_profile_id = $2 AND status = 'pending' AND expires_at > now()`,
          [campaignId, access.profileId],
        );
        if (Number(pending.rows[0]?.n) >= MAX_PENDING_UPLOADS) {
          return {
            kind: 'quota',
            message: 'You have too many uploads in progress. Finish or wait for them first.',
          };
        }
        const used = await c.query<{ n: string }>(
          `SELECT (COALESCE((SELECT sum(byte_size) FROM assets WHERE campaign_id = $1 AND deleted_at IS NULL), 0)
                 + COALESCE((SELECT sum(declared_byte_size) FROM asset_upload_intents
                              WHERE campaign_id = $1 AND status = 'pending' AND expires_at > now()), 0))::text AS n`,
          [campaignId],
        );
        if (Number(used.rows[0]?.n) + body.byteSize > CAMPAIGN_STORAGE_QUOTA_BYTES) {
          return {
            kind: 'quota',
            message: 'This campaign has reached its storage limit. Delete unused images first.',
          };
        }

        const objectKey = newObjectKey(campaignId, body.kind, body.mimeType);
        const r = await c.query<{ id: string }>(
          `INSERT INTO asset_upload_intents
             (campaign_id, created_by_profile_id, intended_use, kind, object_key, declared_mime_type,
              declared_byte_size, declared_sha256, idempotency_key, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(mins => $10))
           RETURNING id`,
          [
            campaignId,
            access.profileId,
            JSON.stringify(intendedUse),
            body.kind,
            objectKey,
            body.mimeType,
            body.byteSize,
            body.sha256 ?? null,
            idempotencyKey,
            UPLOAD_INTENT_TTL_MINUTES,
          ],
        );
        const u = await store.createUploadUrl({
          objectKey,
          contentType: body.mimeType,
          expiresSeconds: UPLOAD_URL_TTL_SECONDS,
        });
        return {
          kind: 'ok',
          uploadId: r.rows[0]?.id ?? '',
          url: u.url,
          headers: u.headers,
          expiresAt: u.expiresAt,
        };
      });
    },

    async confirm(campaignId, access, uploadId) {
      // Phase 1: lock the intent and decide what to do (no slow I/O inside the lock).
      const intent = await pool.query<{
        id: string;
        kind: UploadKind;
        object_key: string;
        declared_mime_type: string;
        declared_byte_size: string;
        declared_sha256: string | null;
        intended_use: { displayName?: string; type?: string; actorId?: string };
        status: string;
        expired: boolean;
        confirmed_asset_id: string | null;
      }>(
        `SELECT id, kind, object_key, declared_mime_type, declared_byte_size::text AS declared_byte_size,
                declared_sha256, intended_use, status, (expires_at <= now()) AS expired, confirmed_asset_id
           FROM asset_upload_intents
          WHERE id = $1 AND campaign_id = $2 AND created_by_profile_id = $3`,
        [uploadId, campaignId, access.profileId],
      );
      const it = intent.rows[0];
      if (!it) return { kind: 'not_found' };
      if (it.status === 'confirmed' && it.confirmed_asset_id) {
        const a = await pool.query<AssetRow>(
          `SELECT ${ASSET_COLUMNS} FROM assets a WHERE a.id = $1`,
          [it.confirmed_asset_id],
        );
        const row = a.rows[0];
        return row
          ? { kind: 'ok', asset: toAssetSummary(row), replay: true }
          : { kind: 'not_found' };
      }
      if (it.status !== 'pending')
        return {
          kind: 'invalid_state',
          message: 'This upload can no longer be completed. Start a new one.',
        };
      if (it.expired) {
        await pool.query(
          `UPDATE asset_upload_intents SET status = 'expired', updated_at = now() WHERE id = $1 AND status = 'pending'`,
          [it.id],
        );
        await store.deleteObject(it.object_key).catch(() => undefined);
        return { kind: 'invalid_state', message: 'This upload expired. Start a new one.' };
      }

      // Phase 2: verify the stored bytes.
      const head = await store.headObject(it.object_key);
      if (!head.exists)
        return { kind: 'invalid_state', message: 'The file has not been uploaded yet.' };
      const declaredSize = Number(it.declared_byte_size);
      const fail = async (message: string): Promise<ConfirmResult> => {
        await pool.query(
          `UPDATE asset_upload_intents SET status = 'failed', updated_at = now() WHERE id = $1 AND status = 'pending'`,
          [it.id],
        );
        await store.deleteObject(it.object_key).catch(() => undefined); // never keep untrusted bytes
        return { kind: 'rejected', message };
      };
      if ((head.byteSize ?? -1) !== declaredSize || declaredSize > MAX_UPLOAD_BYTES[it.kind]) {
        return fail('The uploaded file size does not match what was declared.');
      }
      const bytes = await readBounded(await store.openStream(it.object_key), declaredSize);
      if (!bytes) return fail('The uploaded file is larger than declared.');
      const verdict =
        it.declared_mime_type === PDF_MIME_TYPE
          ? verifyPdfUpload(bytes, { byteSize: declaredSize, sha256: it.declared_sha256 })
          : await verifyImageUpload(bytes, {
              mimeType: it.declared_mime_type as ImageMimeType,
              byteSize: declaredSize,
              sha256: it.declared_sha256,
            });
      if (!verdict.ok) return fail(verdict.reason);

      // Phase 3: record exactly one asset (a concurrent confirm loses the race safely).
      return inTransaction(pool, async (c): Promise<ConfirmResult> => {
        const locked = await c.query<{ status: string; confirmed_asset_id: string | null }>(
          `SELECT status, confirmed_asset_id FROM asset_upload_intents WHERE id = $1 FOR UPDATE`,
          [it.id],
        );
        const now = locked.rows[0];
        if (now?.status === 'confirmed' && now.confirmed_asset_id) {
          const a = await c.query<AssetRow>(
            `SELECT ${ASSET_COLUMNS} FROM assets a WHERE a.id = $1`,
            [now.confirmed_asset_id],
          );
          const row = a.rows[0];
          return row
            ? { kind: 'ok', asset: toAssetSummary(row), replay: true }
            : { kind: 'not_found' };
        }
        if (now?.status !== 'pending')
          return {
            kind: 'invalid_state',
            message: 'This upload can no longer be completed. Start a new one.',
          };
        const metadata =
          typeof it.intended_use.displayName === 'string'
            ? { displayName: it.intended_use.displayName }
            : {};
        const inserted = await c.query<AssetRow>(
          `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type,
                               byte_size, checksum_sha256, image_width, image_height, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING id, kind, mime_type, byte_size::text AS byte_size, image_width, image_height, metadata, created_at`,
          [
            campaignId,
            access.profileId,
            it.kind,
            bucket,
            it.object_key,
            verdict.mimeType,
            verdict.byteSize,
            verdict.sha256,
            verdict.width,
            verdict.height,
            JSON.stringify(metadata),
          ],
        );
        const row = inserted.rows[0];
        if (!row) throw new Error('asset insert returned nothing');
        if (it.intended_use.type === 'characterSheet' && it.intended_use.actorId) {
          // Attach to the character, replacing (and retiring) any earlier PDF.
          const fresh = await loadCampaignAccess(c, campaignId, access.profileId, 'share');
          if (!fresh || !(await maySetSheetPdf(c, campaignId, fresh, it.intended_use.actorId))) {
            throw new Error('character sheet target vanished');
          }
          const prev = await c.query<{ sheet_pdf_asset_id: string | null }>(
            `SELECT sheet_pdf_asset_id FROM actors WHERE id = $1 AND campaign_id = $2 FOR UPDATE`,
            [it.intended_use.actorId, campaignId],
          );
          await c.query(
            `UPDATE actors SET sheet_pdf_asset_id = $3 WHERE id = $1 AND campaign_id = $2`,
            [it.intended_use.actorId, campaignId, row.id],
          );
          const old = prev.rows[0]?.sheet_pdf_asset_id;
          if (old) await c.query(`UPDATE assets SET deleted_at = now() WHERE id = $1`, [old]);
        }
        if (it.intended_use.type === 'characterPortrait' && it.intended_use.actorId) {
          // The character's picture, replacing (and retiring) any earlier one.
          const fresh = await loadCampaignAccess(c, campaignId, access.profileId, 'share');
          if (!fresh || !(await maySetSheetPdf(c, campaignId, fresh, it.intended_use.actorId))) {
            throw new Error('character portrait target vanished');
          }
          const prev = await c.query<{ portrait_asset_id: string | null }>(
            `SELECT portrait_asset_id FROM actors WHERE id = $1 AND campaign_id = $2 FOR UPDATE`,
            [it.intended_use.actorId, campaignId],
          );
          await c.query(
            `UPDATE actors SET portrait_asset_id = $3, updated_at = now() WHERE id = $1 AND campaign_id = $2`,
            [it.intended_use.actorId, campaignId, row.id],
          );
          const old = prev.rows[0]?.portrait_asset_id;
          if (old && old !== row.id) {
            await c.query(`UPDATE assets SET deleted_at = now() WHERE id = $1`, [old]);
          }
        }
        await c.query(
          `UPDATE asset_upload_intents SET status = 'confirmed', confirmed_asset_id = $2, updated_at = now() WHERE id = $1`,
          [it.id, row.id],
        );
        return { kind: 'ok', asset: toAssetSummary(row), replay: false };
      });
    },

    async list(campaignId, access, kind) {
      const manager = can(access, 'assets.manage');
      const r = await pool.query<AssetRow>(
        `SELECT ${ASSET_COLUMNS} FROM assets a
          WHERE a.campaign_id = $1 AND a.deleted_at IS NULL AND a.mime_type <> 'application/pdf'
            AND ($2::text IS NULL OR a.kind = $2)
            AND ($3::boolean OR EXISTS (
                  SELECT 1 FROM campaign_state cs JOIN scenes s ON s.id = cs.active_scene_id
                   WHERE cs.campaign_id = a.campaign_id AND s.background_asset_id = a.id AND NOT s.is_archived))
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 500`,
        [campaignId, kind ?? null, manager],
      );
      return r.rows.map(toAssetSummary);
    },

    async access(campaignId, profileId, assetId) {
      const who = await loadCampaignAccess(pool, campaignId, profileId);
      if (!who) return { kind: 'not_found' };
      // Linked-resource rule (ASSET_STORAGE §8): managers see any live campaign image;
      // others only the background of the campaign's active, unarchived scene.
      const r = await pool.query<{ object_key: string }>(
        `SELECT a.object_key FROM assets a
          WHERE a.id = $1 AND a.campaign_id = $2 AND a.deleted_at IS NULL
            AND a.mime_type <> 'application/pdf' -- character PDFs: only via the character
            AND ($3::boolean OR EXISTS (
                  SELECT 1 FROM campaign_state cs JOIN scenes s ON s.id = cs.active_scene_id
                   WHERE cs.campaign_id = a.campaign_id AND s.background_asset_id = a.id AND NOT s.is_archived)
                 -- A character's portrait: every member sees the party's faces.
                 OR EXISTS (
                  SELECT 1 FROM actors x
                   WHERE x.portrait_asset_id = a.id AND x.campaign_id = a.campaign_id
                     AND x.kind = 'pc' AND x.creation_status <> 'retired'))`,
        [assetId, campaignId, can(who, 'assets.manage')],
      );
      const row = r.rows[0];
      if (!row) return { kind: 'not_found' };
      const u = await store.createDownloadUrl({
        objectKey: row.object_key,
        expiresSeconds: ASSET_READ_TTL_SECONDS,
      });
      return { kind: 'ok', url: u.url, expiresAt: u.expiresAt };
    },

    async sheetPdfAccess(campaignId, profileId, actorId) {
      const who = await loadCampaignAccess(pool, campaignId, profileId);
      if (!who) return { kind: 'not_found' };
      // Same rule as the full sheet: owner, or who may manage/review every character.
      const r = await pool.query<{ object_key: string; owner_profile_id: string | null }>(
        `SELECT s.object_key, a.owner_profile_id FROM actors a
           JOIN assets s ON s.id = a.sheet_pdf_asset_id AND s.campaign_id = a.campaign_id AND s.deleted_at IS NULL
          WHERE a.id = $1 AND a.campaign_id = $2 AND a.kind = 'pc'`,
        [actorId, campaignId],
      );
      const row = r.rows[0];
      const full =
        row &&
        (row.owner_profile_id === profileId ||
          can(who, 'characters.manage_all') ||
          can(who, 'characters.review'));
      if (!row || !full) return { kind: 'not_found' };
      const u = await store.createDownloadUrl({
        objectKey: row.object_key,
        expiresSeconds: ASSET_READ_TTL_SECONDS,
      });
      return { kind: 'ok', url: u.url, expiresAt: u.expiresAt };
    },

    async removeSheetPdf(campaignId, profileId, actorId) {
      return inTransaction(pool, async (c) => {
        const who = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!who || !(await maySetSheetPdf(c, campaignId, who, actorId)))
          return { kind: 'not_found' as const };
        const prev = await c.query<{ sheet_pdf_asset_id: string | null }>(
          `SELECT sheet_pdf_asset_id FROM actors WHERE id = $1 AND campaign_id = $2 FOR UPDATE`,
          [actorId, campaignId],
        );
        const old = prev.rows[0]?.sheet_pdf_asset_id;
        if (!old) return { kind: 'not_found' as const };
        await c.query(`UPDATE actors SET sheet_pdf_asset_id = NULL WHERE id = $1`, [actorId]);
        await c.query(`UPDATE assets SET deleted_at = now() WHERE id = $1`, [old]);
        return { kind: 'ok' as const };
      });
    },

    async softDelete(campaignId, access, assetId) {
      return inTransaction(pool, async (c): Promise<DeleteResult> => {
        const fresh = await loadCampaignAccess(c, campaignId, access.profileId, 'share');
        if (!fresh || !can(fresh, 'assets.manage')) return { kind: 'not_found' };
        const a = await c.query(
          `SELECT 1 FROM assets WHERE id = $1 AND campaign_id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [assetId, campaignId],
        );
        if (!a.rowCount) return { kind: 'not_found' };
        const used = await c.query(
          `SELECT 1 FROM scenes WHERE background_asset_id = $1
           UNION ALL SELECT 1 FROM scene_objects WHERE asset_id = $1
           UNION ALL SELECT 1 FROM actors WHERE sheet_pdf_asset_id = $1 LIMIT 1`,
          [assetId],
        );
        if (used.rowCount) return { kind: 'in_use' };
        // Logical delete only; bytes are removed later by controlled cleanup (§7.5).
        await c.query(`UPDATE assets SET deleted_at = now() WHERE id = $1`, [assetId]);
        return { kind: 'ok' };
      });
    },
  };
}

/**
 * Report (and with `apply`, remove) uploads that were never confirmed and have expired.
 * Report-first by design: nothing is deleted unless asked (ASSET_STORAGE §7.3).
 */
export async function cleanupExpiredUploads(
  pool: pg.Pool,
  store: PrivateAssetStore,
  opts: { apply: boolean; graceMinutes?: number },
): Promise<{ found: number; removed: number }> {
  const r = await pool.query<{ id: string; object_key: string }>(
    `SELECT id, object_key FROM asset_upload_intents
      WHERE status = 'pending' AND expires_at < now() - make_interval(mins => $1)
      ORDER BY expires_at LIMIT 1000`,
    [opts.graceMinutes ?? 5],
  );
  let removed = 0;
  if (opts.apply) {
    for (const row of r.rows) {
      await store.deleteObject(row.object_key).catch(() => undefined); // may never have been uploaded
      const u = await pool.query(
        `UPDATE asset_upload_intents SET status = 'expired', updated_at = now() WHERE id = $1 AND status = 'pending'`,
        [row.id],
      );
      removed += u.rowCount ?? 0;
    }
  }
  return { found: r.rows.length, removed };
}
