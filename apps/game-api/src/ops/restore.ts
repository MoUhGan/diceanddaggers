import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import type { Env } from '../env.js';
import { createS3Client } from '../infra/storage.js';
import type { BackupManifest } from './backup.js';
import { tableCounts } from './backup.js';
import { isLoopbackHost, parsePgUrl, runPgTool, sha256File } from './common.js';
import { emptyBucket, inventory, putObject } from './object-store.js';

/**
 * Restore a local backup into the ISOLATED, DISPOSABLE restore target only
 * (vtt_restore + vtt-local-restore; T0.36). It never restores over working data:
 * the target must be a local *_restore database and *-restore bucket, and the backup's
 * checksums are verified before anything in the target is touched.
 */

export type RestoreReport = {
  backupDir: string;
  targetDatabase: string;
  targetBucket: string;
  tableCounts: { expected: Record<string, number>; actual: Record<string, number>; match: boolean };
  objects: { expected: number; restored: number; checksumsMatch: boolean };
};

export class RestoreRefusedError extends Error {}

export function readManifest(backupDir: string): BackupManifest {
  return JSON.parse(readFileSync(join(backupDir, 'manifest.json'), 'utf8')) as BackupManifest;
}

/** Throws if any file in the backup differs from its manifest checksum. */
export async function verifyBackupFiles(backupDir: string, m: BackupManifest): Promise<void> {
  if ((await sha256File(join(backupDir, m.database.file))) !== m.database.sha256) {
    throw new Error('Backup corrupted: database dump checksum mismatch');
  }
  for (const o of m.objects.items) {
    if (!/^objects\/\d{6}\.bin$/.test(o.file))
      throw new Error('Backup manifest has an invalid file path');
    if ((await sha256File(join(backupDir, o.file))) !== o.sha256) {
      throw new Error(`Backup corrupted: object checksum mismatch (${o.file})`);
    }
  }
}

function assertRestoreTarget(databaseUrl: string, storage: Env['storage']): void {
  const conn = parsePgUrl(databaseUrl);
  if (!/_restore$/.test(conn.database) || !isLoopbackHost(conn.host)) {
    throw new RestoreRefusedError('Restore target must be a local *_restore database');
  }
  if (!/-restore$/.test(storage.bucket) || !isLoopbackHost(new URL(storage.endpoint).hostname)) {
    throw new RestoreRefusedError('Restore target must be a local *-restore bucket');
  }
}

async function resetDatabase(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const db = await client.query<{ db: string }>('SELECT current_database() AS db');
    if (!/_restore$/.test(db.rows[0]?.db ?? '')) throw new RestoreRefusedError('not a restore DB');
    await client.query(`DO $$ DECLARE s record; BEGIN
      FOR s IN SELECT nspname FROM pg_namespace
        WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
      LOOP EXECUTE format('DROP SCHEMA %I CASCADE', s.nspname); END LOOP;
      CREATE SCHEMA public; END $$;`);
  } finally {
    await client.end();
  }
}

export async function restoreBackup(opts: {
  backupDir: string;
  databaseUrl: string;
  storage: Env['storage'];
}): Promise<RestoreReport> {
  assertRestoreTarget(opts.databaseUrl, opts.storage);
  const m = readManifest(opts.backupDir);
  await verifyBackupFiles(opts.backupDir, m);

  // --- Database ------------------------------------------------------------------
  const conn = parsePgUrl(opts.databaseUrl);
  await resetDatabase(opts.databaseUrl);
  await runPgTool(
    'pg_restore',
    [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--single-transaction',
      '-h',
      conn.host,
      '-p',
      conn.port,
      '-U',
      conn.user,
      '-d',
      conn.database,
      join(opts.backupDir, m.database.file),
    ],
    conn,
  );
  const actual = await tableCounts(opts.databaseUrl);

  // --- Objects -------------------------------------------------------------------
  const s3 = createS3Client(opts.storage);
  try {
    await emptyBucket(s3, opts.storage.bucket);
    for (const o of m.objects.items) {
      const body = readFileSync(join(opts.backupDir, o.file));
      await putObject(s3, opts.storage.bucket, o.key, body, o.contentType);
    }
    const restored = await inventory(s3, opts.storage.bucket);
    const expectedByKey = new Map(m.objects.items.map((o) => [o.key, o.sha256]));
    const checksumsMatch =
      restored.length === m.objects.items.length &&
      restored.every((o) => expectedByKey.get(o.key) === o.sha256);
    return {
      backupDir: opts.backupDir,
      targetDatabase: conn.database,
      targetBucket: opts.storage.bucket,
      tableCounts: {
        expected: m.database.tableCounts,
        actual,
        match: JSON.stringify(actual) === JSON.stringify(m.database.tableCounts),
      },
      objects: { expected: m.objects.count, restored: restored.length, checksumsMatch },
    };
  } finally {
    s3.destroy();
  }
}
