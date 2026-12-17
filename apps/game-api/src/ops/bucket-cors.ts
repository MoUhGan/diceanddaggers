import { PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { loadEnv } from '../env.js';
import { createS3Client } from '../infra/storage.js';

/**
 * Hosted pre-deploy step (Gate C): let the web origin PUT/GET objects in the private bucket
 * with the short-lived presigned URLs game-api hands out. Without this the browser's direct
 * upload is blocked by CORS. Locally SeaweedFS gets the same rule from services.ps1.
 *
 * Idempotent; a failure is reported but does not block the deploy (the provider may manage
 * CORS itself). Prints the bucket name and origin only, never credentials.
 */
const env = loadEnv();
const s3 = createS3Client(env.storage);
try {
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: env.storage.bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: [env.webOrigin],
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: ['content-type'],
            ExposeHeaders: ['etag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  console.warn(`[bucket-cors] ${env.storage.bucket}: uploads allowed from ${env.webOrigin}`);
} catch (err) {
  console.warn(
    `[bucket-cors] could not set CORS on ${env.storage.bucket}:`,
    err instanceof Error ? err.name : 'unknown error',
  );
} finally {
  s3.destroy();
}
