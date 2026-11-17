import { createHash } from 'node:crypto';
import sharp, { type Metadata } from 'sharp';
import { MAX_IMAGE_MEGAPIXELS, MAX_IMAGE_SIDE_PX, type ImageMimeType } from '@vtt/shared';

/**
 * Server-side verification of an uploaded file's ACTUAL bytes (ASSET_STORAGE.md §7,
 * API_CONTRACTS.md §7.3) — T2.25. Nothing the browser claimed is trusted:
 *
 *  - exact size and (if declared) SHA-256 must match;
 *  - the real type comes from the file's leading bytes (magic numbers) and must equal
 *    the declared type — so an HTML/SVG file renamed to .png fails here;
 *  - the image must actually decode (`sharp`), within the dimension and megapixel caps,
 *    and its decoded format must agree with the magic bytes.
 */

export type Verified = {
  ok: true;
  mimeType: ImageMimeType;
  byteSize: number;
  sha256: string;
  width: number;
  height: number;
};
export type Rejected = { ok: false; reason: string };

export function sniffImageType(b: Uint8Array): ImageMimeType | null {
  const at = (i: number, bytes: number[]) => bytes.every((v, k) => b[i + k] === v);
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}

const SHARP_FORMAT: Record<ImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
};

export async function verifyImageUpload(
  bytes: Uint8Array,
  declared: { mimeType: ImageMimeType; byteSize: number; sha256?: string | null },
): Promise<Verified | Rejected> {
  if (bytes.byteLength !== declared.byteSize) {
    return { ok: false, reason: 'The uploaded file size does not match what was declared.' };
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (declared.sha256 && declared.sha256 !== sha256) {
    return { ok: false, reason: 'The uploaded file does not match its declared checksum.' };
  }
  const sniffed = sniffImageType(bytes);
  if (!sniffed) return { ok: false, reason: 'The file is not a PNG, JPEG or WebP image.' };
  if (sniffed !== declared.mimeType) {
    return { ok: false, reason: 'The file type does not match what was declared.' };
  }
  let meta: Metadata;
  try {
    // limitInputPixels guards decoding itself (no gigapixel "decompression bombs").
    meta = await sharp(bytes, {
      limitInputPixels: MAX_IMAGE_MEGAPIXELS * 1_000_000,
      failOn: 'error',
    }).metadata();
    // Decode fully once so truncated/corrupt data is caught, not just a valid header.
    await sharp(bytes, {
      limitInputPixels: MAX_IMAGE_MEGAPIXELS * 1_000_000,
      failOn: 'error',
    }).stats();
  } catch {
    return { ok: false, reason: 'The image could not be read. It may be damaged or too large.' };
  }
  const { width, height, format } = meta;
  if (!width || !height || format !== SHARP_FORMAT[sniffed]) {
    return { ok: false, reason: 'The image could not be read.' };
  }
  if (
    width > MAX_IMAGE_SIDE_PX ||
    height > MAX_IMAGE_SIDE_PX ||
    width * height > MAX_IMAGE_MEGAPIXELS * 1_000_000
  ) {
    return {
      ok: false,
      reason: `Images can be at most ${MAX_IMAGE_SIDE_PX}×${MAX_IMAGE_SIDE_PX} pixels and ${MAX_IMAGE_MEGAPIXELS} megapixels.`,
    };
  }
  return { ok: true, mimeType: sniffed, byteSize: bytes.byteLength, sha256, width, height };
}

export type VerifiedPdf = {
  ok: true;
  mimeType: 'application/pdf';
  byteSize: number;
  sha256: string;
  width: null;
  height: null;
};

/**
 * A PDF (a player's existing character sheet): exact size and checksum, the `%PDF-`
 * signature at the very start and an end-of-file marker near the end, so a renamed HTML
 * file or a truncated download is refused. Content is not rendered by the server.
 */
export function verifyPdfUpload(
  bytes: Uint8Array,
  declared: { byteSize: number; sha256?: string | null },
): VerifiedPdf | Rejected {
  if (bytes.byteLength !== declared.byteSize) {
    return { ok: false, reason: 'The uploaded file size does not match what was declared.' };
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (declared.sha256 && declared.sha256 !== sha256) {
    return { ok: false, reason: 'The uploaded file does not match its declared checksum.' };
  }
  const head = Buffer.from(bytes.subarray(0, 5)).toString('latin1');
  const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.byteLength - 2048))).toString('latin1');
  if (head !== '%PDF-' || !tail.includes('%%EOF')) {
    return { ok: false, reason: 'The file is not a complete PDF.' };
  }
  return {
    ok: true,
    mimeType: 'application/pdf',
    byteSize: bytes.byteLength,
    sha256,
    width: null,
    height: null,
  };
}
