import { z } from 'zod';

/**
 * Private asset contracts (API_CONTRACTS.md §7, ASSET_STORAGE.md §7–§8; ADR-043) — T2.25.
 * Phase 2A uploads: scene backgrounds (`map`) and token images (`token`). Portraits
 * arrive with characters (T2.07); handouts with journals (Phase 4).
 */

export const UPLOAD_KINDS = ['map', 'token'] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

const MiB = 1024 * 1024;
/** ASSET_STORAGE §7.1 defaults (application limits, not provider limits). */
export const MAX_UPLOAD_BYTES: Record<UploadKind, number> = { map: 25 * MiB, token: 5 * MiB };
export const MAX_IMAGE_SIDE_PX = 8192;
export const MAX_IMAGE_MEGAPIXELS = 40;
/** Uploads in progress per person per campaign, and stored bytes per campaign. */
export const MAX_PENDING_UPLOADS = 10;
export const CAMPAIGN_STORAGE_QUOTA_BYTES = 1024 * MiB;
export const UPLOAD_URL_TTL_SECONDS = 300;
export const UPLOAD_INTENT_TTL_MINUTES = 15;
export const ASSET_READ_TTL_SECONDS = 60;

/** What an upload is for; the kind must match. */
export const IntendedUse = z.discriminatedUnion('type', [
  z.object({ type: z.literal('sceneBackground') }).strict(),
  z.object({ type: z.literal('tokenImage') }).strict(),
]);
export type IntendedUse = z.infer<typeof IntendedUse>;
const KIND_FOR_USE: Record<IntendedUse['type'], UploadKind> = {
  sceneBackground: 'map',
  tokenImage: 'token',
};

/** File names are display-only private metadata: control/bidi characters and paths stripped. */
export function displayFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  return [...base.normalize('NFC')]
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return (
        cp >= 0x20 &&
        cp !== 0x7f &&
        !(cp >= 0x80 && cp <= 0x9f) &&
        !(cp >= 0x200b && cp <= 0x200f) &&
        !(cp >= 0x202a && cp <= 0x202e) &&
        !(cp >= 0x2060 && cp <= 0x2069) &&
        cp !== 0xfeff
      );
    })
    .join('')
    .trim()
    .slice(0, 120);
}

export const UploadIntentRequest = z
  .object({
    kind: z.enum(UPLOAD_KINDS),
    fileName: z.string().min(1).max(255),
    mimeType: z.enum(IMAGE_MIME_TYPES),
    byteSize: z.number().int().positive(),
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    intendedUse: IntendedUse,
  })
  .strict()
  .superRefine((b, ctx) => {
    if (KIND_FOR_USE[b.intendedUse.type] !== b.kind) {
      ctx.addIssue({
        code: 'custom',
        path: ['intendedUse'],
        message: `A ${b.intendedUse.type} upload must be a ${KIND_FOR_USE[b.intendedUse.type]}.`,
      });
    }
    if (b.byteSize > MAX_UPLOAD_BYTES[b.kind]) {
      ctx.addIssue({
        code: 'custom',
        path: ['byteSize'],
        message: `A ${b.kind} image can be at most ${MAX_UPLOAD_BYTES[b.kind] / MiB} MiB.`,
      });
    }
    if (displayFileName(b.fileName).length === 0) {
      ctx.addIssue({ code: 'custom', path: ['fileName'], message: 'The file name is not usable.' });
    }
  });
export type UploadIntentRequest = z.input<typeof UploadIntentRequest>;
export type UploadIntentBody = z.output<typeof UploadIntentRequest>;

export const UploadIntentResponse = z
  .object({
    uploadId: z.uuid(),
    method: z.literal('PUT'),
    uploadUrl: z.string(),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.string(),
  })
  .strict();
export type UploadIntentResponse = z.infer<typeof UploadIntentResponse>;

export const ConfirmUploadRequest = z.object({ uploadId: z.uuid() }).strict();

/** Safe asset metadata. Never the bucket, object key or a signed URL. */
export const AssetSummary = z
  .object({
    id: z.uuid(),
    kind: z.enum(['map', 'token', 'portrait', 'handout', 'prop', 'other']),
    mimeType: z.string(),
    byteSize: z.number().int(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    displayName: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();
export type AssetSummary = z.infer<typeof AssetSummary>;

export const AssetListResponse = z
  .object({ data: z.array(AssetSummary), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type AssetListResponse = z.infer<typeof AssetListResponse>;

export const AssetAccess = z.object({ url: z.string(), expiresAt: z.string() }).strict();
export type AssetAccess = z.infer<typeof AssetAccess>;
