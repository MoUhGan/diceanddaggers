import type pg from 'pg';
import journal from '../drizzle/meta/_journal.json' with { type: 'json' };

/**
 * Migrations this build of the code expects (inlined at build time, so it also works
 * inside bundled apps where the drizzle/ folder is not on disk).
 */
export const EXPECTED_MIGRATIONS: readonly { tag: string; when: number }[] = journal.entries.map(
  (e) => ({ tag: e.tag, when: e.when }),
);

export type MigrationStatus = {
  expected: number;
  applied: number;
  latestApplied: string | null;
  upToDate: boolean;
};

/** Compare the database's migration history with what this code expects (T0.40). */
export async function migrationStatus(pool: pg.Pool): Promise<MigrationStatus> {
  const exists = await pool.query<{ t: string | null }>(
    `SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`,
  );
  const whens = exists.rows[0]?.t
    ? (
        await pool.query<{ created_at: string }>(
          'SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY id',
        )
      ).rows.map((r) => Number(r.created_at))
    : [];
  const appliedSet = new Set(whens);
  const latest = [...EXPECTED_MIGRATIONS].reverse().find((m) => appliedSet.has(m.when));
  const upToDate = EXPECTED_MIGRATIONS.every((m) => appliedSet.has(m.when));
  return {
    expected: EXPECTED_MIGRATIONS.length,
    applied: whens.length,
    latestApplied: latest?.tag ?? null,
    upToDate,
  };
}
