import type { S3Client } from '@aws-sdk/client-s3';
import { inventory } from './object-store.js';

/**
 * Asset reconciliation (T0.35, ASSET_STORAGE.md §11 "Reconciliation report").
 * Compares what the database says should exist against what the bucket holds.
 * REPORT ONLY: it never deletes or rewrites anything; destructive cleanup needs a
 * separate, human-reviewed step.
 */
export type ReferencedObject = {
  objectKey: string;
  sha256?: string | null;
  byteSize?: number | null;
};

export type ReconciliationReport = {
  referencedPresent: number;
  missing: string[]; // referenced by the DB, absent from the bucket
  orphaned: string[]; // in the bucket, referenced by nothing
  mismatched: string[]; // present but size/checksum differs from the DB record
};

export async function reconcile(
  referenced: ReferencedObject[],
  s3: S3Client,
  bucket: string,
): Promise<ReconciliationReport> {
  const stored = new Map((await inventory(s3, bucket)).map((o) => [o.key, o]));
  const referencedKeys = new Set(referenced.map((r) => r.objectKey));
  const report: ReconciliationReport = {
    referencedPresent: 0,
    missing: [],
    orphaned: [],
    mismatched: [],
  };

  for (const r of referenced) {
    const o = stored.get(r.objectKey);
    if (!o) {
      report.missing.push(r.objectKey);
      continue;
    }
    const badHash = r.sha256 != null && r.sha256 !== o.sha256;
    const badSize = r.byteSize != null && r.byteSize !== o.bytes;
    if (badHash || badSize) report.mismatched.push(r.objectKey);
    else report.referencedPresent++;
  }
  for (const key of stored.keys()) if (!referencedKeys.has(key)) report.orphaned.push(key);
  report.missing.sort();
  report.orphaned.sort();
  report.mismatched.sort();
  return report;
}
