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

/** Which of these (session, user) pairs are still active? One query for all sockets. */
export type ActiveSessionsQuery = (
  pairs: readonly { sessionId: string; authUserId: string }[],
) => Promise<Set<string>>;

export function createActiveSessionsQuery(pool: pg.Pool): ActiveSessionsQuery {
  return async (pairs) => {
    if (pairs.length === 0) return new Set();
    const r = await pool.query<{ id: string }>(
      `SELECT s.id
         FROM session s
         JOIN unnest($1::text[], $2::text[]) AS w(sid, uid) ON w.sid = s.id AND w.uid = s.user_id
         JOIN profiles p ON p.auth_user_id = s.user_id
        WHERE s.expires_at > now()`,
      [pairs.map((p) => p.sessionId), pairs.map((p) => p.authUserId)],
    );
    return new Set(r.rows.map((x) => x.id));
  };
}
