'use client';

import {
  HERO_PROMPT_MAX,
  HeroPortraitReply,
  heroPortraitPrompt,
  type CharacterSheet,
  type HeroDescriptionInput,
} from '@vtt/shared';
import type { DerivedSheet } from '@vtt/game-engine';
import { useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { uploadImage, UploadError } from '../../lib/upload';
import { Icon } from '../ui/icon';
import { useDerived } from './sheet-view';

/**
 * Paint my hero (owner request 2026-12-18): turn the character's choices into a description the
 * player can edit, have the server paint it, and keep it as the character's portrait through
 * the normal private portrait upload. Shown on the builder's Review step and the sheet.
 */

/** Gear worth showing in a portrait besides weapons and armour. */
const SHOWN_GEAR =
  /holy symbol|amulet|emblem|reliquary|arcane focus|crystal|orb|rod|staff|wand|druidic focus|sprig of mistletoe|yew wand|lute|flute|drum|horn|lyre|bagpipes|viol|shawm|pan flute|dulcimer|spellbook|book|quiver/i;

/** The description input from a derived level-1+ sheet and the names the builder shows. */
export function heroInputFromSheet(
  d: Pick<DerivedSheet, 'armorClassNote' | 'attacks' | 'size' | 'equipment' | 'scores'>,
  names: {
    species?: string | null | undefined;
    className?: string | null | undefined;
    classDetail?: string | null | undefined;
    background?: string | null | undefined;
    alignment?: string | null | undefined;
    appearance?: string | null | undefined;
    backstory?: string | null | undefined;
  },
): HeroDescriptionInput {
  const count = ['', '', 'two', 'three', 'four', 'five'];
  return {
    ...names,
    size: d.size,
    scores: d.scores,
    armor: d.armorClassNote,
    weapons: d.attacks.map((a) =>
      a.count && a.count > 1 ? `${count[a.count] ?? a.count} ${a.name}s` : `a ${a.name}`,
    ),
    gear: d.equipment
      .map((i) => i.replace(/^\d+ /, ''))
      .filter((i) => SHOWN_GEAR.test(i))
      .map((i) => `a ${i.replace(/\s*\(.*\)$/, '').toLowerCase()}`),
  };
}

/** The painter's own reasons (busy, out of credit, not set up) are safe and more useful. */
const paintFailure = (err: unknown) =>
  err instanceof GameApiError && err.failure.code.startsWith('AI_')
    ? err.failure.message
    : describeFailure(err);

const jpegFile = (base64: string): File => {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], 'hero-portrait.jpg', { type: 'image/jpeg' });
};

export function HeroPainter({
  campaignId,
  actorId,
  hero,
  onDone,
  lead = 'Turn your choices into a painted portrait of your hero.',
  compact = false,
}: {
  campaignId: string;
  actorId: string;
  hero: HeroDescriptionInput;
  onDone: () => void;
  lead?: string;
  /** A small button that opens the painter in a pop-up (the sheet's narrow photo column). */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'paint' | 'save' | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}`;

  const start = () => {
    setText(heroPortraitPrompt(hero));
    setOpen(true);
    setSaved(false);
    setError(null);
  };

  const paint = async () => {
    setBusy('paint');
    setError(null);
    try {
      const { json } = await callGameApi(`${base}/portrait/paint`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ description: text.trim() }),
      });
      setImage(HeroPortraitReply.parse(json).data.imageBase64);
    } catch (err) {
      setError(paintFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const keep = async () => {
    if (!image) return;
    setBusy('save');
    setError(null);
    try {
      await uploadImage({
        campaignId,
        file: jpegFile(image),
        kind: 'portrait',
        intendedUse: { type: 'characterPortrait', actorId },
        idempotencyKey: crypto.randomUUID(),
      });
      setImage(null);
      setOpen(false);
      setSaved(true);
      onDone();
    } catch (err) {
      setError(err instanceof UploadError ? err.message : describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    setOpen(false);
    setImage(null);
    setError(null);
  };

  if (!open && compact) {
    return (
      <button
        type="button"
        className="button-link portrait-upload-btn hero-paint-mini"
        onClick={start}
        data-testid="hero-paint-open"
      >
        <Icon name="palette" /> Paint my hero
      </button>
    );
  }

  if (!open) {
    return (
      <div className="hero-painter card-inset" data-testid="hero-painter">
        <div className="hero-painter-head">
          <Icon name="palette" />
          <div>
            <strong>Paint my hero</strong>
            <p className="muted small">
              {saved ? 'Your painted portrait is on the character.' : lead}
            </p>
          </div>
        </div>
        <button type="button" onClick={start} data-testid="hero-paint-open">
          <Icon name="sparkles" /> {saved ? 'Paint another' : 'Paint my hero'}
        </button>
      </div>
    );
  }

  const panel = (
    <div className="hero-painter card-inset open" data-testid="hero-painter">
      <div className="hero-painter-head">
        <Icon name="palette" />
        <div>
          <strong>Paint my hero</strong>
          <p className="muted small">
            Made from your choices. Change any words you like, then paint.
          </p>
        </div>
      </div>
      <label className="stack small">
        <span className="visually-hidden">Describe your hero</span>
        <textarea
          rows={5}
          value={text}
          maxLength={HERO_PROMPT_MAX}
          disabled={busy !== null}
          onChange={(e) => setText(e.target.value)}
          data-testid="hero-paint-text"
        />
      </label>
      {image && (
        <img
          className="hero-painter-preview"
          src={`data:image/jpeg;base64,${image}`}
          alt="A painted portrait of your hero"
          width={320}
          height={320}
        />
      )}
      {busy === 'paint' && (
        <p className="muted small" role="status">
          <Icon name="sparkles" /> Painting your hero… this takes about a minute.
        </p>
      )}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}
      <div className="hero-painter-actions">
        {image && (
          <button
            type="button"
            className="primary"
            disabled={busy !== null}
            onClick={() => void keep()}
            data-testid="hero-paint-keep"
          >
            {busy === 'save' ? (
              'Saving…'
            ) : (
              <>
                <Icon name="check" /> Use this portrait
              </>
            )}
          </button>
        )}
        <button
          type="button"
          className={image ? undefined : 'primary'}
          disabled={busy !== null || !text.trim()}
          onClick={() => void paint()}
          data-testid="hero-paint-go"
        >
          <Icon name="sparkles" /> {image ? 'Paint again' : 'Paint'}
        </button>
        <button type="button" className="link-button" disabled={busy !== null} onClick={close}>
          Cancel
        </button>
      </div>
    </div>
  );

  if (!compact) return panel;
  return (
    <div className="notice-backdrop fate-light" onClick={() => busy === null && close()}>
      <div
        className="dash-modal hero-painter-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Paint my hero"
        onClick={(e) => e.stopPropagation()}
      >
        {panel}
      </div>
    </div>
  );
}

/** The painter for a saved character sheet: builder characters use their rules choices. */
export function SheetHeroPainter({ sheet, onDone }: { sheet: CharacterSheet; onDone: () => void }) {
  const d = useDerived(sheet);
  const names = {
    species: d?.speciesLabel ?? sheet.speciesLabel,
    className: d?.classLabel ?? sheet.classLabel,
    classDetail: d?.subclassLabel,
    background: d?.backgroundLabel ?? sheet.backgroundLabel,
    alignment: (sheet.build as { alignment?: string } | null)?.alignment,
    appearance: sheet.appearance,
    backstory: sheet.backstory,
  };
  return (
    <HeroPainter
      campaignId={sheet.campaignId}
      actorId={sheet.id}
      hero={
        d
          ? heroInputFromSheet(d, names)
          : {
              ...names,
              size: sheet.size === 'small' ? 'small' : null,
              scores: sheet.abilityScores,
            }
      }
      onDone={onDone}
      compact
    />
  );
}
