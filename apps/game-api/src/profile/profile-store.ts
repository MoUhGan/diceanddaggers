import type pg from 'pg';
import type { MeRecord, ProfileChanges, ProfileStore, UpdateResult } from './me-routes.js';

/**
 * PostgreSQL-backed own-profile store (T1.10). Every statement is keyed by the caller's
 * profile id from the verified token — never by a client-supplied identifier.
 *
 * Revision = `updated_at` in whole microseconds; each update sets it from
 * `clock_timestamp()`, so a write always produces a new ETag.
 */

type Row = {
  profile_id: string;
  display_name: string;
  email: string;
  email_verified: boolean;
  preferences: unknown;
  updated_at: Date;
  rev: string;
};

const REV = `(extract(epoch FROM p.updated_at) * 1000000)::bigint::text`;

const toRecord = (r: Row): MeRecord => ({
  profileId: r.profile_id,
  displayName: r.display_name,
  email: r.email,
  emailVerified: r.email_verified,
  preferences: r.preferences,
  updatedAt: r.updated_at,
  rev: r.rev,
});

export function createProfileStore(pool: pg.Pool): ProfileStore {
  return {
    async get(profileId) {
      const r = await pool.query<Row>(
        `SELECT p.id AS profile_id, p.display_name, u.email, u.email_verified,
                p.preferences, p.updated_at, ${REV} AS rev
           FROM profiles p
           JOIN "user" u ON u.id = p.auth_user_id
          WHERE p.id = $1`,
        [profileId],
      );
      const row = r.rows[0];
      return row ? toRecord(row) : null;
    },

    async update(profileId, changes: ProfileChanges, expectedRev): Promise<UpdateResult> {
      // One statement: the precondition check, the display-name change and the
      // preferences MERGE (onto whatever is stored now, so concurrent changes to
      // different preferences are not lost) happen atomically.
      const r = await pool.query<Row>(
        `WITH upd AS (
           UPDATE profiles p
              SET display_name = COALESCE($2::text, p.display_name),
                  preferences = CASE
                    WHEN $3::jsonb IS NULL THEN p.preferences
                    ELSE (CASE WHEN jsonb_typeof(p.preferences) = 'object'
                               THEN p.preferences ELSE '{}'::jsonb END)
                         || $3::jsonb || '{"version":1}'::jsonb
                  END,
                  updated_at = clock_timestamp()
            WHERE p.id = $1
              AND ($4::text IS NULL OR ${REV} = $4::text)
           RETURNING p.*
         )
         SELECT p.id AS profile_id, p.display_name, u.email, u.email_verified,
                p.preferences, p.updated_at, ${REV} AS rev
           FROM upd p
           JOIN "user" u ON u.id = p.auth_user_id`,
        [
          profileId,
          changes.displayName ?? null,
          changes.preferences ? JSON.stringify(changes.preferences) : null,
          expectedRev,
        ],
      );
      const row = r.rows[0];
      if (row) return { status: 'ok', record: toRecord(row) };
      const exists = await pool.query('SELECT 1 FROM profiles WHERE id = $1', [profileId]);
      return exists.rowCount ? { status: 'stale' } : { status: 'missing' };
    },
  };
}
