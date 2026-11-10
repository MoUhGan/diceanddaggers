import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Provider-neutral private asset store (ASSET_STORAGE.md §4) — a BYTE service only.
 * It does not decide who may see what: the Phase 2 domain services authorize the
 * linked scene/actor/handout first, then ask this adapter for a short-lived URL.
 * The same code targets local SeaweedFS now and a private Railway Bucket at Gate C.
 */

export const ASSET_KINDS = ['map', 'token', 'portrait', 'handout', 'prop'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** Extensions are chosen from VERIFIED content type, never from a user's file name. */
const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** Hard ceiling for any signed URL, whatever a caller asks for (ASSET_STORAGE.md §8). */
export const MAX_URL_TTL_SECONDS = 300;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_RE = new RegExp(
  `^campaigns/${UUID}/(${ASSET_KINDS.join('|')})/${UUID}/${UUID}\\.(png|jpg|webp|pdf)$`,
);

/** Server-generated opaque key: campaigns/<campaign>/<kind>/<asset>/<object>.<ext> (§6). */
export function newObjectKey(campaignId: string, kind: AssetKind, contentType: string): string {
  const ext = EXT_BY_TYPE[contentType];
  if (!ext) throw new Error('Unsupported content type');
  if (!ASSET_KINDS.includes(kind)) throw new Error('Unsupported asset kind');
  const key = `campaigns/${campaignId}/${kind}/${randomUUID()}/${randomUUID()}.${ext}`;
  assertObjectKey(key);
  return key;
}

/** Rejects anything that is not exactly a server-generated key (no ../, schemes, etc.). */
export function assertObjectKey(key: string): void {
  if (!KEY_RE.test(key)) throw new Error('Invalid object key');
}

function ttl(seconds: number): number {
  if (!Number.isInteger(seconds) || seconds < 1) throw new Error('Invalid URL lifetime');
  return Math.min(seconds, MAX_URL_TTL_SECONDS);
}

export class PrivateAssetStore {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
  ) {}

  async createUploadUrl(input: {
    objectKey: string;
    contentType: string;
    expiresSeconds: number;
  }): Promise<{ method: 'PUT'; url: string; headers: Record<string, string>; expiresAt: Date }> {
    assertObjectKey(input.objectKey);
    const expiresIn = ttl(input.expiresSeconds);
    const url = await getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.objectKey,
        ContentType: input.contentType,
      }),
      { expiresIn, signableHeaders: new Set(['content-type']) },
    );
    return {
      method: 'PUT',
      url,
      headers: { 'Content-Type': input.contentType },
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }

  async createDownloadUrl(input: {
    objectKey: string;
    expiresSeconds: number;
  }): Promise<{ url: string; expiresAt: Date }> {
    assertObjectKey(input.objectKey);
    const expiresIn = ttl(input.expiresSeconds);
    const url = await getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.bucket, Key: input.objectKey }),
      { expiresIn },
    );
    return { url, expiresAt: new Date(Date.now() + expiresIn * 1000) };
  }

  async headObject(
    objectKey: string,
  ): Promise<{ exists: boolean; byteSize?: number; contentType?: string; etag?: string }> {
    assertObjectKey(objectKey);
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }));
      return {
        exists: true,
        ...(r.ContentLength !== undefined ? { byteSize: r.ContentLength } : {}),
        ...(r.ContentType ? { contentType: r.ContentType } : {}),
        ...(r.ETag ? { etag: r.ETag } : {}),
      };
    } catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) {
        return { exists: false };
      }
      throw e;
    }
  }

  async openStream(objectKey: string): Promise<Readable> {
    assertObjectKey(objectKey);
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }));
    return r.Body as Readable;
  }

  async putObject(input: {
    objectKey: string;
    body: Uint8Array | Readable;
    contentType: string;
  }): Promise<void> {
    assertObjectKey(input.objectKey);
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.objectKey,
        Body: input.body,
        ContentType: input.contentType,
      }),
    );
  }

  /** New immutable copy (replacing an image = new key, never overwrite in place). */
  async copyObject(sourceKey: string, targetKey: string): Promise<void> {
    assertObjectKey(sourceKey);
    assertObjectKey(targetKey);
    await this.s3.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: targetKey,
        CopySource: `${this.bucket}/${sourceKey}`,
      }),
    );
  }

  async deleteObject(objectKey: string): Promise<void> {
    assertObjectKey(objectKey);
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }));
  }

  async listPrefix(
    prefix: string,
    continuation?: string,
  ): Promise<{ keys: string[]; continuation?: string }> {
    if (!/^campaigns\/[0-9a-f-]{36}\//.test(prefix)) throw new Error('Invalid prefix');
    const r = await this.s3.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        ContinuationToken: continuation,
      }),
    );
    return {
      keys: (r.Contents ?? []).flatMap((o) => (o.Key ? [o.Key] : [])),
      ...(r.IsTruncated && r.NextContinuationToken
        ? { continuation: r.NextContinuationToken }
        : {}),
    };
  }
}
