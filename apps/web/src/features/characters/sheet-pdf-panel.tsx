'use client';

import { MAX_UPLOAD_BYTES, type CharacterSheet } from '@vtt/shared';
import { useRef, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { uploadImage, UploadError } from '../../lib/upload';

/**
 * An uploaded PDF of the player's existing character sheet. Only the owner and the DM side
 * (who see the full sheet) can open it; the server checks every request and only ever
 * hands out a link that works for 60 seconds.
 */

const MiB = 1024 * 1024;
const size = (n: number) => (n >= MiB ? `${(n / MiB).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export function SheetPdfPanel({
  campaignId,
  actorId,
  initial,
  canChange,
}: {
  campaignId: string;
  actorId: string;
  initial: CharacterSheet['sheetPdf'];
  canChange: boolean;
}) {
  const [pdf, setPdf] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}/sheet-pdf`;

  const upload = async (file: File) => {
    setError(null);
    setBusy('Uploading…');
    try {
      const asset = await uploadImage({
        campaignId,
        file,
        kind: 'handout',
        intendedUse: { type: 'characterSheet', actorId },
        idempotencyKey: crypto.randomUUID(),
        onStage: (s) => setBusy(s === 'verifying' ? 'Checking the file…' : 'Uploading…'),
        onProgress: (f) => setBusy(`Uploading… ${Math.round(f * 100)}%`),
      });
      setPdf({
        fileName: asset.displayName ?? file.name,
        byteSize: asset.byteSize,
        uploadedAt: asset.createdAt,
      });
    } catch (err) {
      setError(err instanceof UploadError ? err.message : describeFailure(err));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const open = async () => {
    setError(null);
    // Open the tab now (inside the click) so pop-up blockers allow it; fill it in after.
    const tab = window.open('about:blank', '_blank');
    try {
      const { json } = await callGameApi(url);
      const link = (json as { data: { url: string } }).data.url;
      if (tab) {
        tab.opener = null;
        tab.location.href = link;
      } else {
        window.location.href = link;
      }
    } catch (err) {
      tab?.close();
      setError(describeFailure(err));
    }
  };

  const remove = async () => {
    if (!window.confirm('Remove the uploaded character sheet PDF?')) return;
    setError(null);
    setBusy('Removing…');
    try {
      await callGameApi(url, { method: 'DELETE' });
      setPdf(null);
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  if (!pdf && !canChange) return null;
  return (
    <section aria-labelledby="sheet-pdf-heading" className="card stack" data-testid="sheet-pdf">
      <h2 id="sheet-pdf-heading" className="small">
        Character sheet PDF
      </h2>
      {pdf ? (
        <p>
          <strong>{pdf.fileName}</strong>{' '}
          <span className="muted small">
            ({size(pdf.byteSize)}, uploaded {new Date(pdf.uploadedAt).toLocaleDateString()})
          </span>
        </p>
      ) : (
        <p className="muted small">
          Already have a character sheet? Upload it as a PDF so you and the DM can open it any time.
          Only you and the DM side can see it.
        </p>
      )}
      <div className="row">
        {pdf && (
          <button type="button" onClick={() => void open()} disabled={busy !== null}>
            Open PDF
          </button>
        )}
        {canChange && (
          <label className="button-link" style={{ position: 'relative', cursor: 'pointer' }}>
            {pdf ? 'Replace PDF' : 'Upload PDF'}
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              data-testid="sheet-pdf-input"
              disabled={busy !== null}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
          </label>
        )}
        {pdf && canChange && (
          <button
            type="button"
            className="danger"
            onClick={() => void remove()}
            disabled={busy !== null}
          >
            Remove
          </button>
        )}
      </div>
      <p className="muted small">PDF only, up to {MAX_UPLOAD_BYTES.handout / MiB} MB.</p>
      {busy && (
        <p className="small" role="status">
          {busy}
        </p>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </section>
  );
}
