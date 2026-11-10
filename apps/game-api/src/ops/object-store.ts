import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { sha256 } from './common.js';

export type StoredObject = { key: string; bytes: number; sha256: string; contentType?: string };

export async function listKeys(s3: S3Client, bucket: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys.sort();
}

export async function readObject(
  s3: S3Client,
  bucket: string,
  key: string,
): Promise<{ body: Uint8Array; contentType?: string }> {
  const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const body = (await r.Body?.transformToByteArray()) ?? new Uint8Array();
  return { body, ...(r.ContentType ? { contentType: r.ContentType } : {}) };
}

/** Every object in the bucket with its size and SHA-256 (reads the bytes). */
export async function inventory(s3: S3Client, bucket: string): Promise<StoredObject[]> {
  const out: StoredObject[] = [];
  for (const key of await listKeys(s3, bucket)) {
    const { body, contentType } = await readObject(s3, bucket, key);
    out.push({
      key,
      bytes: body.byteLength,
      sha256: sha256(body),
      ...(contentType ? { contentType } : {}),
    });
  }
  return out;
}

export async function putObject(
  s3: S3Client,
  bucket: string,
  key: string,
  body: Uint8Array,
  contentType?: string,
): Promise<void> {
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

export async function emptyBucket(s3: S3Client, bucket: string): Promise<number> {
  const keys = await listKeys(s3, bucket);
  for (let i = 0; i < keys.length; i += 500) {
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: keys.slice(i, i + 500).map((Key) => ({ Key })) },
      }),
    );
  }
  return keys.length;
}
