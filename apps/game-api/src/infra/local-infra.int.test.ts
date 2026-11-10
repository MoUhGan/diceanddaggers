/**
 * P0-03 local infrastructure checks against the REAL local services
 * (PostgreSQL 17 + SeaweedFS), using only the disposable test environment.
 *
 *   T0.13  dev/test isolation (database and bucket)
 *   T0.14  private bucket: AS-01 round-trip, AS-02 isolation, AS-20 no anonymous access
 *   T0.15  server-side connectivity + readiness probes
 */
import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool, databaseProbe } from './database.js';
import { createS3Client, storageProbe } from './storage.js';

const env = loadEnv(process.env);
const DEV_DATABASE = 'vtt_dev';
const DEV_BUCKET = 'vtt-local-dev';

/** Same credentials, different database name. */
function urlForDatabase(database: string): string {
  const u = new URL(env.databaseUrl);
  u.pathname = `/${database}`;
  return u.toString();
}

async function connectError(connectionString: string): Promise<{ code?: string } | null> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 3_000 });
  try {
    await client.connect();
    return null;
  } catch (e) {
    return e as { code?: string };
  } finally {
    await client.end().catch(() => {});
  }
}

async function s3ErrorName(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'NO_ERROR';
  } catch (e) {
    const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
    return `${err.name ?? 'Error'}:${err.$metadata?.httpStatusCode ?? '?'}`;
  }
}

describe('PostgreSQL test environment (T0.13, T0.15)', () => {
  let pool: pg.Pool;
  beforeAll(() => {
    pool = createDbPool(env.databaseUrl);
  });
  afterAll(async () => {
    await pool.end();
  });

  it('connects as the least-privilege test role to the test database', async () => {
    const r = await pool.query<{ db: string; usr: string; tz: string }>(
      `SELECT current_database() AS db, current_user AS usr, current_setting('TimeZone') AS tz`,
    );
    expect(r.rows[0]).toEqual({ db: 'vtt_test', usr: 'vtt_test_app', tz: 'UTC' });

    const role = await pool.query<{
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role.rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolbypassrls: false,
    });
  });

  it('round-trips a record (temporary table, nothing persisted)', async () => {
    const client = await pool.connect();
    try {
      await client.query(
        'CREATE TEMP TABLE p003_roundtrip (id uuid PRIMARY KEY, note text NOT NULL)',
      );
      const id = randomUUID();
      await client.query('INSERT INTO p003_roundtrip (id, note) VALUES ($1, $2)', [id, 'hello']);
      const r = await client.query<{ note: string }>(
        'SELECT note FROM p003_roundtrip WHERE id = $1',
        [id],
      );
      expect(r.rows).toEqual([{ note: 'hello' }]);
    } finally {
      client.release();
    }
  });

  it('the test role cannot connect to the dev or maintenance databases', async () => {
    for (const db of [DEV_DATABASE, 'postgres']) {
      const err = await connectError(urlForDatabase(db));
      expect(err, `connecting to ${db} should fail`).not.toBeNull();
      expect(err?.code).toBe('42501'); // insufficient_privilege: permission denied for database
    }
  });

  it('readiness probe reports the database as ok', async () => {
    await expect(databaseProbe(pool).check()).resolves.toEqual({ ok: true });
  });
});

describe('private object store test bucket (T0.14)', () => {
  let s3: S3Client;
  beforeAll(() => {
    s3 = createS3Client(env.storage);
  });
  afterAll(() => {
    s3.destroy();
  });

  it('AS-01: put / head / get / delete round-trip on the test bucket', async () => {
    const Key = `p0-03/${randomUUID()}.txt`;
    const Bucket = env.storage.bucket;
    const body = `round-trip ${randomUUID()}`;
    await s3.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType: 'text/plain' }));
    try {
      const head = await s3.send(new HeadObjectCommand({ Bucket, Key }));
      expect(head.ContentLength).toBe(Buffer.byteLength(body));
      const got = await s3.send(new GetObjectCommand({ Bucket, Key }));
      expect(await got.Body?.transformToString()).toBe(body);
    } finally {
      await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    }
    expect(await s3ErrorName(s3.send(new HeadObjectCommand({ Bucket, Key })))).toMatch(/:404$/);
  });

  it('AS-02: test credentials cannot read, list or write the dev bucket', async () => {
    const Key = `p0-03/${randomUUID()}.txt`;
    expect(await s3ErrorName(s3.send(new HeadBucketCommand({ Bucket: DEV_BUCKET })))).toMatch(
      /:403$/,
    );
    expect(await s3ErrorName(s3.send(new ListObjectsV2Command({ Bucket: DEV_BUCKET })))).toMatch(
      /AccessDenied:403/,
    );
    expect(
      await s3ErrorName(s3.send(new PutObjectCommand({ Bucket: DEV_BUCKET, Key, Body: 'x' }))),
    ).toMatch(/AccessDenied:403/);
    expect(await s3ErrorName(s3.send(new GetObjectCommand({ Bucket: DEV_BUCKET, Key })))).toMatch(
      /:403$/,
    );
  });

  it('AS-20: anonymous and wrong-credential access is refused (S3, filer and listing)', async () => {
    const Bucket = env.storage.bucket;
    const Key = `p0-03/${randomUUID()}.txt`;
    await s3.send(
      new PutObjectCommand({ Bucket, Key, Body: 'private', ContentType: 'text/plain' }),
    );
    try {
      // Unsigned S3 requests.
      const anonGet = await fetch(`${env.storage.endpoint}/${Bucket}/${Key}`);
      expect(anonGet.status).toBe(403);
      expect(await anonGet.text()).not.toContain('private');
      expect((await fetch(`${env.storage.endpoint}/${Bucket}?list-type=2`)).status).toBe(403);
      expect((await fetch(`${env.storage.endpoint}/`)).status).toBe(403);

      // Filer HTTP port bypass (would serve bucket files without S3 auth if not JWT-protected).
      const filer = await fetch(`http://127.0.0.1:8888/buckets/${Bucket}/${Key}`);
      expect(filer.status).toBe(401);
      expect(await filer.text()).not.toContain('private');
      expect((await fetch(`http://127.0.0.1:8888/buckets/${Bucket}/`)).status).toBe(401);

      // Signed with a forged key.
      const forged = new S3Client({
        endpoint: env.storage.endpoint,
        region: env.storage.region,
        forcePathStyle: true,
        credentials: { accessKeyId: 'VTTLOCALFORGED00000000', secretAccessKey: 'wrong' },
        maxAttempts: 1,
      });
      try {
        expect(await s3ErrorName(forged.send(new GetObjectCommand({ Bucket, Key })))).toMatch(
          /:403$/,
        );
      } finally {
        forged.destroy();
      }
    } finally {
      await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    }
  });

  it('readiness probe: ok for the own bucket, fails for a bucket outside its scope', async () => {
    await expect(storageProbe(s3, env.storage.bucket).check()).resolves.toEqual({ ok: true });
    await expect(storageProbe(s3, DEV_BUCKET).check()).rejects.toBeTruthy();
  });
});
