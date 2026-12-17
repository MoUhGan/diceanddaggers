import type pg from 'pg';

/**
 * Whether this profile's account has a confirmed email. Required to join a campaign (NEW-B),
 * and to create a campaign or send invitations (owner request 2026-12-17).
 */
export async function hasVerifiedEmail(
  c: Pick<pg.PoolClient, 'query'>,
  profileId: string,
): Promise<boolean> {
  const r = await c.query<{ email_verified: boolean }>(
    `SELECT u.email_verified FROM profiles p JOIN "user" u ON u.id = p.auth_user_id WHERE p.id = $1`,
    [profileId],
  );
  return r.rows[0]?.email_verified === true;
}
