import pg from 'pg';
import type { ReadinessProbe } from '../app.js';

/**
 * Server-side PostgreSQL pool. The connection string is server-only config and is
 * never logged or returned to clients. Drizzle (P0-05) will wrap this same pool.
 */
export function createDbPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 3_000,
    idleTimeoutMillis: 30_000,
    // Bound runaway queries; individual transactions can lower this.
    statement_timeout: 15_000,
    application_name: 'vtt-game-api',
  });
  // An idle client erroring (e.g. PostgreSQL restarted) must not crash the process;
  // the pool discards it and the next query reconnects.
  pool.on('error', () => {});
  return pool;
}

export function databaseProbe(pool: pg.Pool): ReadinessProbe {
  return {
    name: 'database',
    check: async () => {
      const r = await pool.query<{ ok: number }>('SELECT 1 AS ok');
      return { ok: r.rows[0]?.ok === 1 };
    },
  };
}
