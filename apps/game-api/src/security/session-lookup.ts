import type pg from 'pg';
import type { SessionLookup } from './game-access.js';

/**
 * Database-backed session check for game-access tokens (AUTH §4.2 "Session
 * revocation"): the Better Auth session must exist, belong to the token's user and be
 * unexpired, and that user must have a VTT profile. One indexed query per request is
 * fine at this scale and makes logout/reset take effect on the very next request.
 */
export function createSessionLookup(pool: pg.Pool): SessionLookup {
  return async (sessionId, authUserId) => {
    const r = await pool.query<{ profile_id: string }>(
      `SELECT p.id AS profile_id
         FROM session s
         JOIN profiles p ON p.auth_user_id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2 AND s.expires_at > now()`,
      [sessionId, authUserId],
    );
    const row = r.rows[0];
    return row ? { profileId: row.profile_id } : null;
  };
}
