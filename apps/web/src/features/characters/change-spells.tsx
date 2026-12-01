'use client';

import { Icon } from '../ui/icon';
import {
  levelNeeds,
  spellCounts,
  spellsFor,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
} from '@vtt/game-engine';
import { CharacterResponse, type CharacterSheet } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { SpellPicker } from './spell-picker';

/**
 * Change spells on the sheet (owner request 2026-11-23): the level 1 builder locks once a
 * character levels up, so this is where spells change afterwards. The prepared list can
 * change any time (the rules allow it after a Long Rest); cantrips only while the
 * character is a draft. The server re-checks every choice.
 */
export function ChangeSpells({
  campaignId,
  sheet,
  d,
  onSheet,
}: {
  campaignId: string;
  sheet: CharacterSheet;
  d: DerivedSheet;
  onSheet?: ((s: CharacterSheet) => void) | undefined;
}) {
  const build = sheet.build as CharacterBuild;
  const levels = sheet.levels as LevelEntry[];
  const draft = sheet.status === 'draft';
  const [open, setOpen] = useState(false);
  const [cantrips, setCantrips] = useState<string[]>([]);
  const [prepared, setPrepared] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // How many prepared spells, and up to which spell level, at the level they are at.
  const need = d.level > 1 ? levelNeeds(build, levels.slice(0, -1), d.level) : null;
  const preparedMax = need ? need.prepared : spellCounts(build).prepared;
  const maxLevel = need ? need.maxSpellLevel : 1;
  const mi = build.magicInitiate?.cantrips ?? [];
  const book = d.spells.spellbook.map((s) => s.id);
  const cantripOptions = spellsFor(build.classId, 0).filter((s) => !mi.includes(s.id));
  const preparedOptions = Array.from({ length: maxLevel }, (_, i) => i + 1)
    .flatMap((l) => spellsFor(build.classId, l))
    .filter((s) => build.classId !== 'wizard' || book.includes(s.id));

  const start = () => {
    setCantrips(d.spells.cantrips.map((s) => s.id));
    setPrepared(d.spells.prepared.map((s) => s.id));
    setError(null);
    setOpen(true);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/spells`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'if-match': `"${sheet.version}"` },
          body: JSON.stringify({ cantrips, prepared }),
        },
      );
      const next = CharacterResponse.parse(json).data;
      if (next.view === 'full') onSheet?.(next.sheet);
      setOpen(false);
    } catch (err) {
      setError(
        err instanceof GameApiError && err.failure.status === 412
          ? 'The sheet changed meanwhile. Reload the page and try again.'
          : describeFailure(err),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <p>
        <button type="button" className="button-link" onClick={start}>
          <Icon name="pencil" /> Change spells
        </button>{' '}
        <span className="muted small">
          {draft
            ? 'Swap cantrips and prepared spells while the character is a draft.'
            : 'Swap your prepared spells (after a Long Rest).'}
        </span>
      </p>
    );
  }

  const ready =
    prepared.length === preparedMax && (!draft || cantrips.length === d.spells.cantrips.length);
  return (
    <section className="card stack" aria-label="Change spells">
      {draft && d.spells.cantrips.length > 0 && (
        <SpellPicker
          label="Cantrips"
          options={cantripOptions}
          selected={cantrips}
          max={d.spells.cantrips.length}
          onChange={setCantrips}
        />
      )}
      {preparedMax > 0 && (
        <SpellPicker
          label={`Prepared spells (level 1–${maxLevel})`}
          options={preparedOptions}
          selected={prepared}
          max={preparedMax}
          onChange={setPrepared}
        />
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p>
        <button type="button" className="primary" disabled={!ready || busy} onClick={save}>
          {busy ? 'Saving…' : 'Save spells'}
        </button>{' '}
        <button type="button" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </p>
    </section>
  );
}
