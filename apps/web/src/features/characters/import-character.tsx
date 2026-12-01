'use client';

import { Icon } from '../ui/icon';
import {
  CHARACTER_FILE_MAX_BYTES,
  CharacterResponse,
  MAX_UPLOAD_BYTES,
  MyLibraryResponse,
} from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { uploadImage, UploadError } from '../../lib/upload';
import { readSheetPdf, type ImportResult } from './sheet-pdf-import';

/**
 * "⇪ Import" in Your characters (owner request 2026-11-24): no DM or table needed.
 * - A Dice & Daggers character file (.json, from ⬇ Download character): checked by the server.
 * - A character sheet PDF: the fields a fillable sheet has fill a new character, and the PDF
 *   stays attached so the player and the DM can open it.
 * Either way the character lands in the player's library as a draft.
 */
export function ImportCharacter() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const library = async () =>
    MyLibraryResponse.parse((await callGameApi('/api/me/library', { method: 'POST' })).json).data
      .campaignId;
  const open = (lib: string, id: string) =>
    router.push(`/campaigns/${encodeURIComponent(lib)}/characters/${encodeURIComponent(id)}`);
  const idOf = (json: unknown) => {
    const d = CharacterResponse.parse(json).data;
    return d.view === 'full' ? d.sheet.id : d.summary.id;
  };

  const fromFile = async (file: File) => {
    setError(null);
    if (file.size > CHARACTER_FILE_MAX_BYTES) {
      setError('That file is too big to be a character file.');
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(await file.text());
    } catch {
      setError('That is not a Dice & Daggers character file (.json).');
      return;
    }
    setBusy('Importing…');
    try {
      const lib = await library();
      const { json } = await callGameApi('/api/me/library/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      open(lib, idOf(json));
    } catch (err) {
      setError(describeFailure(err));
      setBusy(null);
    }
  };

  const fromPdf = async (file: File) => {
    setError(null);
    if (file.size > MAX_UPLOAD_BYTES.handout) {
      setError('That PDF is too big to upload.');
      return;
    }
    setBusy('Reading the sheet…');
    try {
      const found = await readSheetPdf(file).catch((): ImportResult => ({
        fieldCount: 0,
        values: {},
      }));
      const fallbackName =
        file.name
          .replace(/\.pdf$/i, '')
          .slice(0, 80)
          .trim() || 'New character';
      const values = { ...found.values, name: found.values.name || fallbackName };
      const lib = await library();
      const create = (body: object) =>
        callGameApi(`/api/campaigns/${encodeURIComponent(lib)}/actors`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
          body: JSON.stringify(body),
        });
      // If a value the sheet held is not accepted, start from the name alone.
      const made = await create(values).catch(() => create({ name: values.name }));
      const id = idOf(made.json);
      setBusy('Attaching the PDF…');
      await uploadImage({
        campaignId: lib,
        file,
        kind: 'handout',
        intendedUse: { type: 'characterSheet', actorId: id },
        idempotencyKey: crypto.randomUUID(),
      });
      open(lib, id);
    } catch (err) {
      setError(err instanceof UploadError ? err.message : describeFailure(err));
      setBusy(null);
    }
  };

  const picker = (accept: string, label: string, onPick: (f: File) => void) => (
    <label className="button-link" style={{ position: 'relative', cursor: 'pointer' }}>
      {label}
      <input
        type="file"
        accept={accept}
        disabled={busy !== null}
        style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onPick(f);
        }}
      />
    </label>
  );

  return (
    <div className="stack" data-testid="import-character">
      <h2>
        <Icon name="bring-in" /> Import a character
      </h2>
      <div className="stack">
        <h3 className="small">Dice &amp; Daggers character file</h3>
        <p className="muted small">
          The <code>.character.json</code> file from{' '}
          <strong>
            <Icon name="download" /> Download character
          </strong>{' '}
          on a sheet. Everything comes back: builder choices, level-ups, spells, backpack and coins.
        </p>
        <p>
          {picker('.json,application/json', 'Choose a character file', (f) => void fromFile(f))}
        </p>
      </div>
      <div className="stack">
        <h3 className="small">Character sheet PDF</h3>
        <p className="muted small">
          A fillable PDF sheet fills in the name, class, level, scores, HP and AC it holds. Check
          them on the sheet. The PDF stays attached so you and your DM can open it.
        </p>
        <p>{picker('.pdf,application/pdf', 'Choose a PDF sheet', (f) => void fromPdf(f))}</p>
      </div>
      <p className="muted small">
        Imported characters wait in Your characters as drafts. Bring one to a table after you join;
        the DM&apos;s review rules apply there.
      </p>
      {busy && <p role="status">{busy}</p>}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </div>
  );
}
