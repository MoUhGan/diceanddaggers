import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import type { Env } from '../env.js';
import { createS3Client } from '../infra/storage.js';
import { isLoopbackHost, parsePgUrl, runPgTool, sha256, sha256File } from './common.js';
import { listKeys, readObject } from './object-store.js';

/**
 * Local backup (T0.34 database, T0.35 assets). A PostgreSQL dump does NOT contain
 * object-store bytes (ASSET_STORAGE.md §11), so every backup has two halves plus a
 * manifest that ties them together with counts and SHA-256 checksums.
 *
 * Layout:  <root>/<timestamp>-<database>/
 *            manifest.json
 *            database.dump          (pg_dump custom format, no owner/privileges)
 *            objects/000001.bin ... (object bytes; keys live only in the manifest, so an
 *                                    object key can never choose a path on disk)
 */

export type BackupManifest = {
  formatVersion: 1;
  createdAt: string;
  database: {
    name: string;
    file: 'database.dump';
    bytes: number;
    sha256: string;
    tableCounts: Record<string, number>;
  };
  objects: {
    bucket: string;
    count: number;
    totalBytes: number;
    items: { key: string; file: string; bytes: number; sha256: string; contentType?: string }[];
  };
};

/** Exact row count of every user table, keyed "schema.table", using `client`'s snapshot. */
async function countTables(client: pg.Client): Promise<Record<string, number>> {
  const tables = await client.query<{ s: string; t: string }>(
    `SELECT schemaname AS s, tablename AS t FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2`,
  );
  const counts: Record<string, number> = {};
  for (const { s, t } of tables.rows) {
    const r = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${pg.escapeIdentifier(s)}.${pg.escapeIdentifier(t)}`,
    );
    counts[`${s}.${t}`] = r.rows[0]?.n ?? 0;
  }
  return counts;
}

/** Exact row counts at this moment (used to verify a restore). */
export async function tableCounts(databaseUrl: string): Promise<Record<string, number>> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await countTables(client);
  } finally {
    await client.end();
  }
}

export async function createBackup(opts: {
  databaseUrl: string;
  storage: Env['storage'];
  backupRoot: string;
  now?: Date;
}): Promise<{ dir: string; manifest: BackupManifest }> {
  const conn = parsePgUrl(opts.databaseUrl);
  if (!isLoopbackHost(conn.host) || !isLoopbackHost(new URL(opts.storage.endpoint).hostname)) {
    throw new Error('Local backup only: database and object store must be on this machine');
  }
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[:.]/g, '-');
  const dir = join(opts.backupRoot, `${stamp}-${conn.database}`);
  mkdirSync(join(dir, 'objects'), { recursive: true });

  // --- Database half -------------------------------------------------------------
  // Counts and dump must describe the SAME data even while the app keeps writing: hold one
  // REPEATABLE READ snapshot open, count inside it, and let pg_dump reuse it (--snapshot).
  const dumpPath = join(dir, 'database.dump');
  const snap = new pg.Client({ connectionString: opts.databaseUrl });
  await snap.connect();
  let counts: Record<string, number>;
  try {
    await snap.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const id = (await snap.query<{ id: string }>('SELECT pg_export_snapshot() AS id')).rows[0]?.id;
    if (!id) throw new Error('could not export a database snapshot');
    counts = await countTables(snap);
    await runPgTool(
      'pg_dump',
      [
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        `--snapshot=${id}`,
        '-h',
        conn.host,
        '-p',
        conn.port,
        '-U',
        conn.user,
        '-d',
        conn.database,
        '-f',
        dumpPath,
      ],
      conn,
    );
    await snap.query('COMMIT');
  } finally {
    await snap.end();
  }
  // Prove the archive is readable before calling the backup good.
  await runPgTool('pg_restore', ['--list', dumpPath], conn);

  // --- Object half ---------------------------------------------------------------
  const s3 = createS3Client(opts.storage);
  const items: BackupManifest['objects']['items'] = [];
  try {
    const keys = await listKeys(s3, opts.storage.bucket);
    for (const [i, key] of keys.entries()) {
      const { body, contentType } = await readObject(s3, opts.storage.bucket, key);
      const file = `objects/${String(i + 1).padStart(6, '0')}.bin`;
      writeFileSync(join(dir, file), body);
      items.push({
        key,
        file,
        bytes: body.byteLength,
        sha256: sha256(body),
        ...(contentType ? { contentType } : {}),
      });
    }
  } finally {
    s3.destroy();
  }

  const manifest: BackupManifest = {
    formatVersion: 1,
    createdAt: (opts.now ?? new Date()).toISOString(),
    database: {
      name: conn.database,
      file: 'database.dump',
      bytes: statSync(dumpPath).size,
      sha256: await sha256File(dumpPath),
      tableCounts: counts,
    },
    objects: {
      bucket: opts.storage.bucket,
      count: items.length,
      totalBytes: items.reduce((n, o) => n + o.bytes, 0),
      items,
    },
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, manifest };
}
