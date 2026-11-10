/**
 * Phase 0 exit criterion: "a dummy uploaded map file round-trips through the local
 * private S3-compatible adapter with authorization-aware access" (P0-08; AS-01, AS-18,
 * AS-19, AS-20). Uses the test bucket only and deletes its own keys.
 */
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createS3Client } from '../infra/storage.js';
import { sha256 } from '../ops/common.js';
import { MAX_URL_TTL_SECONDS, newObjectKey, PrivateAssetStore } from './private-asset-store.js';

const env = loadEnv(process.env);
let s3: S3Client;
let store: PrivateAssetStore;
const campaign = randomUUID();
const created: string[] = [];

/** A real (tiny, valid) PNG: 2x2 RGB "map". */
function dummyPng(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = (crcTable[(c ^ x) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const raw = Buffer.from([0, 200, 30, 30, 30, 200, 30, 0, 30, 30, 200, 200, 200, 30]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

beforeAll(() => {
  s3 = createS3Client(env.storage);
  store = new PrivateAssetStore(s3, env.storage.bucket);
});
afterAll(async () => {
  for (const k of created) await store.deleteObject(k).catch(() => {});
  s3.destroy();
});

describe('PrivateAssetStore against the local private bucket', () => {
  it('round-trips a dummy map: put, head, stream, copy, list, delete', async () => {
    const png = dummyPng();
    const key = newObjectKey(campaign, 'map', 'image/png');
    created.push(key);
    await store.putObject({ objectKey: key, body: png, contentType: 'image/png' });

    expect(await store.headObject(key)).toMatchObject({
      exists: true,
      byteSize: png.length,
      contentType: 'image/png',
    });
    const chunks: Buffer[] = [];
    for await (const c of await store.openStream(key)) chunks.push(c as Buffer);
    expect(sha256(Buffer.concat(chunks))).toBe(sha256(png));

    const copy = newObjectKey(campaign, 'map', 'image/png');
    created.push(copy);
    await store.copyObject(key, copy);
    expect((await store.listPrefix(`campaigns/${campaign}/`)).keys.sort()).toEqual(
      [key, copy].sort(),
    );

    await store.deleteObject(copy);
    expect(await store.headObject(copy)).toEqual({ exists: false });
  });

  it('presigned PUT then presigned GET work from a plain HTTP client (browser path)', async () => {
    const png = dummyPng();
    const key = newObjectKey(campaign, 'token', 'image/png');
    created.push(key);
    const up = await store.createUploadUrl({
      objectKey: key,
      contentType: 'image/png',
      expiresSeconds: 60,
    });
    expect(up.url).not.toContain(env.storage.secretAccessKey);
    const put = await fetch(up.url, { method: 'PUT', headers: up.headers, body: png });
    expect(put.status).toBe(200);

    const down = await store.createDownloadUrl({ objectKey: key, expiresSeconds: 60 });
    const got = await fetch(down.url);
    expect(got.status).toBe(200);
    expect(sha256(Buffer.from(await got.arrayBuffer()))).toBe(sha256(png));
  });

  it('a signed URL only works for its own object and only until it expires (AS-18)', async () => {
    const key = newObjectKey(campaign, 'portrait', 'image/png');
    const other = newObjectKey(campaign, 'portrait', 'image/png');
    created.push(key, other);
    await store.putObject({ objectKey: key, body: dummyPng(), contentType: 'image/png' });
    await store.putObject({ objectKey: other, body: dummyPng(), contentType: 'image/png' });

    const { url } = await store.createDownloadUrl({ objectKey: key, expiresSeconds: 1 });
    // Same signature pointed at a different object: refused.
    expect((await fetch(url.replace(key, other))).status).toBe(403);
    await new Promise((r) => setTimeout(r, 2_500));
    expect((await fetch(url)).status).toBe(403); // expired
  });

  it('caps URL lifetimes and refuses unsigned access (AS-20)', async () => {
    const key = newObjectKey(campaign, 'handout', 'application/pdf');
    created.push(key);
    const { expiresAt } = await store.createDownloadUrl({ objectKey: key, expiresSeconds: 86_400 });
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(MAX_URL_TTL_SECONDS * 1000 + 1000);
    await store.putObject({
      objectKey: key,
      body: Buffer.from('%PDF-1.4 dummy'),
      contentType: 'application/pdf',
    });
    expect((await fetch(`${env.storage.endpoint}/${env.storage.bucket}/${key}`)).status).toBe(403);
  });
});
