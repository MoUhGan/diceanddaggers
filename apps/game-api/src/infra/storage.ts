import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import type { ReadinessProbe } from '../app.js';
import type { Env } from '../env.js';

/**
 * Server-side S3 client for the private object store (local SeaweedFS now, a
 * private Railway Bucket at Gate C). Credentials are server-only; the browser only
 * ever receives short-lived per-object URLs (Phase 2, ASSET_STORAGE.md §8).
 * The full PrivateAssetStore adapter (ASSET_STORAGE.md §4) is built on this in P0-08.
 */
export function createS3Client(cfg: Env['storage']): S3Client {
  return new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    maxAttempts: 2,
  });
}

export function storageProbe(client: S3Client, bucket: string): ReadinessProbe {
  return {
    name: 'storage',
    check: async () => {
      await client.send(new HeadBucketCommand({ Bucket: bucket }), {
        abortSignal: AbortSignal.timeout(3_000),
      });
      return { ok: true };
    },
  };
}
