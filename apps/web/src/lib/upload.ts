import {
  AssetSummary,
  IMAGE_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  PDF_MIME_TYPE,
  UploadIntentResponse,
  type UploadMimeType,
  type IntendedUse,
  type UploadKind,
} from '@vtt/shared';
import { callGameApi, GameApiError } from './game-api';

/**
 * Browser side of a private upload (T2.25/T2.27): fingerprint → intent → direct PUT to
 * private storage (with progress) → server-verified confirm. The upload URL is a
 * short-lived bearer capability: it lives only in this function and is never stored,
 * logged or shown.
 */

export type UploadStage = 'checking' | 'uploading' | 'verifying' | 'done';

export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

const MiB = 1024 * 1024;

/** Quick client-side precheck — the server re-checks everything from the real bytes. */
export function precheck(file: File, kind: UploadKind): string | null {
  // Some systems report PDFs without a type; trust the extension only as a hint.
  const isPdf = file.type === PDF_MIME_TYPE || (!file.type && /[.]pdf$/i.test(file.name));
  if (kind === 'handout') {
    if (!isPdf) return 'Choose a PDF file.';
  } else if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'Choose a PNG, JPEG or WebP image.';
  }
  if (file.size === 0) return 'That file is empty.';
  if (file.size > MAX_UPLOAD_BYTES[kind]) {
    return `That file is too large (max ${MAX_UPLOAD_BYTES[kind] / MiB} MiB).`;
  }
  return null;
}

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** PUT with progress events (fetch has no upload progress). */
function putWithProgress(
  url: string,
  file: File,
  headers: Record<string, string>,
  onProgress: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new UploadError('The upload did not finish. Try again.'));
    xhr.onerror = () =>
      reject(new UploadError('The upload was interrupted. Check your connection and try again.'));
    xhr.send(file);
  });
}

export async function uploadImage(opts: {
  campaignId: string;
  file: File;
  kind: UploadKind;
  intendedUse: IntendedUse;
  /** One key per chosen file, so a retry never creates a second upload. */
  idempotencyKey: string;
  onStage?: (stage: UploadStage) => void;
  onProgress?: (fraction: number) => void;
}): Promise<AssetSummary> {
  const problem = precheck(opts.file, opts.kind);
  if (problem) throw new UploadError(problem);
  opts.onStage?.('checking');
  const sha256 = await sha256Hex(opts.file);
  const base = `/api/campaigns/${encodeURIComponent(opts.campaignId)}/assets`;
  try {
    const { json } = await callGameApi(`${base}/upload-intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': opts.idempotencyKey },
      body: JSON.stringify({
        kind: opts.kind,
        fileName: opts.file.name,
        mimeType: (opts.kind === 'handout' ? PDF_MIME_TYPE : opts.file.type) as UploadMimeType,
        byteSize: opts.file.size,
        sha256,
        intendedUse: opts.intendedUse,
      }),
    });
    const intent = UploadIntentResponse.parse((json as { data: unknown }).data);
    opts.onStage?.('uploading');
    await putWithProgress(intent.uploadUrl, opts.file, intent.headers, (f) => opts.onProgress?.(f));
    opts.onStage?.('verifying');
    const confirmed = await callGameApi(`${base}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId: intent.uploadId }),
    });
    opts.onStage?.('done');
    return AssetSummary.parse((confirmed.json as { data: unknown }).data);
  } catch (err) {
    if (err instanceof GameApiError) {
      throw new UploadError(err.failure.details[0]?.message ?? err.failure.message);
    }
    throw err;
  }
}
