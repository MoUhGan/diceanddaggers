'use client';

import { Icon } from '../ui/icon';
import { MAX_UPLOAD_BYTES, type CharacterSheet } from '@vtt/shared';
import { useRef, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { uploadImage, UploadError } from '../../lib/upload';
import { readSheetPdf, type ImportedSheet, type ImportResult } from './sheet-pdf-import';

/**
 * An uploaded PDF of the player's existing character sheet. Only the owner and the DM side
 * (who see the full sheet) can open it; the server checks every request and only ever
 * hands out a link that works for 60 seconds.
 */

const MiB = 1024 * 1024;

const FIELD_LABELS: Partial<Record<keyof ImportedSheet, string>> = {
  name: 'Name',
  classLabel: 'Class',
  level: 'Level',
  speciesLabel: 'Species',
  backgroundLabel: 'Background',
  abilityScores: 'Ability scores',
  armorClass: 'Armor Class',
  hpMax: 'HP max',
  hpCurrent: 'HP now',
  tempHp: 'Temporary HP',
  speed: 'Speed',
  size: 'Size',
  appearance: 'Appearance',
  backstory: 'Backstory',
};

function describeValue(k: keyof ImportedSheet, v: unknown): string {
  if (k === 'abilityScores' && v && typeof v === 'object') {
    return Object.entries(v as Record<string, number>)
      .map(([a, n]) => `${a.toUpperCase()} ${n}`)
      .join(', ');
  }
  if (k === 'speed' && v && typeof v === 'object') {
    return `${(v as { walk?: number }).walk ?? ''} ft`;
  }
  const text = String(v);
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}
const size = (n: number) => (n >= MiB ? `${(n / MiB).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export function SheetPdfPanel({
  campaignId,
  actorId,
  initial,
  canChange,
  version,
  canFill,
  onFilled,
  compact = false,
}: {
  /** One row of buttons with the other character options (Edit tab). */
  compact?: boolean;
  campaignId: string;
  actorId: string;
  initial: CharacterSheet['sheetPdf'];
  canChange: boolean;
  /** The sheet's current version (If-Match for filling it). */
  version: number;
  /** May this viewer edit the sheet right now (not locked)? */
  canFill: boolean;
  /** The sheet was filled from the PDF: reload it. */
  onFilled: () => void;
}) {
  const [pdf, setPdf] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<ImportResult | null>(null);
  const [chosen, setChosen] = useState<Set<keyof ImportedSheet>>(new Set());
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}/sheet-pdf`;

  const upload = async (file: File) => {
    setError(null);
    setFound(null);
    setBusy('Uploading…');
    // Read the form fields in the browser while it uploads (never blocks the upload).
    if (canFill) {
      readSheetPdf(file)
        .then((r) => {
          setFound(r);
          setChosen(new Set(Object.keys(r.values) as (keyof ImportedSheet)[]));
        })
        .catch(() => setFound({ fieldCount: 0, values: {} }));
    }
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

  // Apply the ticked values through the normal character update (validated on the server).
  const fill = async () => {
    if (!found) return;
    const changes: ImportedSheet = {};
    for (const k of chosen) Object.assign(changes, { [k]: found.values[k] });
    setBusy('Filling your sheet…');
    setError(null);
    try {
      await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', 'if-match': `"${version}"` },
          body: JSON.stringify({ changes }),
        },
      );
      setFound(null);
      onFilled();
    } catch (err) {
      setError(
        err instanceof GameApiError && err.failure.status === 412
          ? 'Your sheet changed in the meantime. Reload the page and try again.'
          : describeFailure(err),
      );
    } finally {
      setBusy(null);
    }
  };

  if (!pdf && !canChange) return null;
  return (
    <section
      aria-labelledby={compact ? undefined : 'sheet-pdf-heading'}
      aria-label={compact ? 'Character sheet PDF' : undefined}
      className={compact ? 'sheet-action' : 'card stack'}
      data-testid="sheet-pdf"
    >
      {!compact && (
        <h2 id="sheet-pdf-heading" className="small">
          Character sheet PDF
        </h2>
      )}
      {compact ? null : pdf ? (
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
          <button
            type="button"
            onClick={() => void open()}
            disabled={busy !== null}
            title={pdf.fileName}
          >
            <Icon name="file" /> Open PDF
          </button>
        )}
        {canChange && (
          <label className="button-link" style={{ position: 'relative', cursor: 'pointer' }}>
            {pdf ? (
              'Replace PDF'
            ) : (
              <>
                <Icon name="file" /> Upload PDF
              </>
            )}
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
            {compact ? 'Remove PDF' : 'Remove'}
          </button>
        )}
      </div>
      {!compact && (
        <p className="muted small">PDF only, up to {MAX_UPLOAD_BYTES.handout / MiB} MB.</p>
      )}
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
      {found && found.fieldCount === 0 && (
        <p className="small muted" role="status" data-testid="sheet-pdf-nofields">
          This PDF has no fillable fields (it may be scanned or flattened), so its values can’t be
          read automatically. It is still saved — fill in the sheet below by hand.
        </p>
      )}
      {found && found.fieldCount > 0 && Object.keys(found.values).length === 0 && (
        <p className="small muted" role="status">
          This PDF has form fields, but none we recognise. Fill in the sheet below by hand.
        </p>
      )}
      {found && Object.keys(found.values).length > 0 && (
        <div className="stack pdf-import" data-testid="sheet-pdf-import">
          <p>
            <strong>Found in your PDF.</strong> Untick anything you don’t want, then fill your
            sheet.
          </p>
          <ul className="plain">
            {(Object.keys(found.values) as (keyof ImportedSheet)[]).map((k) => (
              <li key={k}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.has(k)}
                    onChange={() =>
                      setChosen((cur) => {
                        const next = new Set(cur);
                        if (next.has(k)) next.delete(k);
                        else next.add(k);
                        return next;
                      })
                    }
                  />{' '}
                  <strong>{FIELD_LABELS[k] ?? k}:</strong> {describeValue(k, found.values[k])}
                </label>
              </li>
            ))}
          </ul>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={chosen.size === 0 || busy !== null}
              onClick={() => void fill()}
              data-testid="sheet-pdf-fill"
            >
              Fill my sheet
            </button>
            <button type="button" onClick={() => setFound(null)}>
              Not now
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
