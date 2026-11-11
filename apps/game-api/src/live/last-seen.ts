import type pg from 'pg';

/**
 * `campaign_members.last_seen_at` (T2.37). Written rarely by the presence tracker; not a
 * member edit, so `version` is untouched. Inactive (removed) members are left alone.
 */
export function createLastSeenWriter(pool: pg.Pool) {
  return async (campaignId: string, profileId: string): Promise<void> => {
    await pool.query(
      `UPDATE campaign_members SET last_seen_at = now()
        WHERE campaign_id = $1 AND profile_id = $2 AND is_active`,
      [campaignId, profileId],
    );
  };
}
