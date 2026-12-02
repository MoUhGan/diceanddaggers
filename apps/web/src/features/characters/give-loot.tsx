'use client';

import { Icon } from '../ui/icon';
import {
  BACKPACK_ITEM_KINDS,
  CharacterListResponse,
  COIN_KINDS,
  LootResponse,
  type BackpackItemKind,
  type CharacterSheet,
  type CoinKind,
  type LootRequest,
} from '@vtt/shared';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { KIND_TEXT } from './backpack-panel';
import { CharacterPortrait } from './character-portrait';

/**
 * DM: hand out loot (owner request 2026-11-22). Pick one or more characters, then an item
 * and/or coins; coins go to each of them or are split between them. The server does it in
 * one transaction and checks that every character belongs to this campaign.
 */
/** An item to start the pop-up with (e.g. a magic item from the story). */
export type LootPreset = { name: string; kind?: BackpackItemKind; notes?: string };

export function GiveLootButton({
  campaignId,
  className,
  preset,
  label = 'Give items or gold',
  title,
}: {
  campaignId: string;
  className?: string;
  /** Start with this item filled in and nobody picked (it is for one hero). */
  preset?: LootPreset;
  label?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className ?? 'give-loot-btn'}
        aria-haspopup="dialog"
        title={title}
        onClick={() => setOpen(true)}
      >
        <Icon name="gift" /> {label}
      </button>
      {open && (
        <GiveLoot
          campaignId={campaignId}
          onClose={() => setOpen(false)}
          {...(preset ? { preset } : {})}
        />
      )}
    </>
  );
}

const NO_COINS: Record<CoinKind, string> = { cp: '', sp: '', ep: '', gp: '', pp: '' };

function GiveLoot({
  campaignId,
  onClose,
  preset,
}: {
  campaignId: string;
  onClose: () => void;
  preset?: LootPreset;
}) {
  const [party, setParty] = useState<CharacterSheet[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState(preset?.name ?? '');
  const [kind, setKind] = useState<BackpackItemKind | ''>(preset?.kind ?? '');
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState(preset?.notes ?? '');
  const [coins, setCoins] = useState(NO_COINS);
  const [mode, setMode] = useState<'each' | 'split'>('each');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`)
      .then(({ json }) => {
        if (!live) return;
        const all = CharacterListResponse.parse(json)
          .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
          .filter((s) => s.status !== 'retired' && s.status !== 'rejected')
          // Characters being played first, then by name.
          .sort(
            (a, b) => Number(b.isSelected) - Number(a.isSelected) || a.name.localeCompare(b.name),
          );
        setParty(all);
        // A story item is for one hero: the DM picks who (already picked when only one hero is
        // being played). Otherwise start with the party.
        const playing = all.filter((s) => s.isSelected).map((s) => s.id);
        if (!preset || playing.length === 1) setPicked(new Set(playing));
      })
      .catch(() => live && setParty([]));
    return () => {
      live = false;
    };
    // Only on open: the preset never changes while the pop-up is up.
  }, [campaignId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const coinNumbers = Object.fromEntries(
    COIN_KINDS.map((k) => [k, Math.max(0, Math.floor(Number(coins[k]) || 0))]),
  ) as Record<CoinKind, number>;
  const hasCoins = COIN_KINDS.some((k) => coinNumbers[k] > 0);
  const hasItem = name.trim().length > 0;
  const ready = picked.size > 0 && (hasItem || hasCoins);

  const give = async () => {
    if (!party) return;
    setBusy(true);
    setMsg(null);
    const body: LootRequest = {
      // In the order shown, so split leftovers go to the first listed.
      actorIds: party.filter((s) => picked.has(s.id)).map((s) => s.id),
      ...(hasItem
        ? {
            item: {
              name: name.trim(),
              quantity: qty,
              ...(kind ? { kind } : {}),
              ...(notes.trim() ? { notes: notes.trim() } : {}),
            },
          }
        : {}),
      ...(hasCoins
        ? {
            coins: Object.fromEntries(
              COIN_KINDS.filter((k) => coinNumbers[k] > 0).map((k) => [k, coinNumbers[k]]),
            ),
            coinMode: mode,
          }
        : {}),
    };
    try {
      const { json } = await callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/loot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      setMsg({ ok: true, text: LootResponse.parse(json).data.message });
      setName('');
      setKind('');
      setQty(1);
      setNotes('');
      setCoins(NO_COINS);
    } catch (e) {
      setMsg({ ok: false, text: describeFailure(e) });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return createPortal(
    <div className="notice-backdrop" onClick={onClose}>
      <div
        className="give-loot"
        role="dialog"
        aria-modal="true"
        aria-labelledby="give-loot-h"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="give-loot-head">
          <h2 id="give-loot-h">
            <Icon name="gift" /> Give items or gold
          </h2>
          <button type="button" className="small" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>

        <fieldset className="give-who">
          <legend>
            To whom{' '}
            {party && party.length > 1 && (
              <button
                type="button"
                className="link-button small"
                onClick={() =>
                  setPicked(
                    picked.size === party.length ? new Set() : new Set(party.map((s) => s.id)),
                  )
                }
              >
                {picked.size === party.length ? 'Nobody' : 'Everyone'}
              </button>
            )}
          </legend>
          {party === null ? (
            <p className="muted small">Loading the party…</p>
          ) : party.length === 0 ? (
            <p className="muted small">No characters in this campaign yet.</p>
          ) : (
            <div className="give-people">
              {party.map((s) => (
                <label key={s.id} className={`give-person${picked.has(s.id) ? ' on' : ''}`}>
                  <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
                  <CharacterPortrait
                    campaignId={campaignId}
                    portraitAssetId={s.portraitAssetId}
                    classLabel={s.classLabel}
                    size={32}
                    name={s.name}
                  />
                  <span>
                    <strong>{s.name}</strong>
                    <small className="muted">
                      {s.ownerDisplayName}
                      {s.isSelected ? '' : ' · not playing'}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="give-item">
          <legend>An item (optional)</legend>
          <div className="backpack-form">
            <label className="field">
              <span>Item</span>
              <input
                value={name}
                maxLength={120}
                placeholder="Potion of Healing, +1 Shield…"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Kind</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as BackpackItemKind | '')}
              >
                <option value="">Guess from the name</option>
                {BACKPACK_ITEM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_TEXT[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>How many each</span>
              <input
                type="number"
                min={1}
                max={9999}
                value={qty}
                onChange={(e) => setQty(Math.max(1, Math.min(9999, Number(e.target.value) || 1)))}
              />
            </label>
            <label className="field backpack-notes">
              <span>Notes (what it does, charges…)</span>
              <textarea
                value={notes}
                maxLength={2000}
                rows={2}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
        </fieldset>

        <fieldset className="give-coins">
          <legend>Coins (optional)</legend>
          <div className="coin-row">
            {COIN_KINDS.map((k) => (
              <label key={k} className={`coin coin-input coin-${k}`}>
                <span className="coin-label">{k.toUpperCase()}</span>
                <input
                  inputMode="numeric"
                  aria-label={`${k.toUpperCase()} to give`}
                  placeholder="0"
                  value={coins[k]}
                  onChange={(e) =>
                    setCoins((c) => ({ ...c, [k]: e.target.value.replace(/[^\d]/g, '') }))
                  }
                />
              </label>
            ))}
          </div>
          {picked.size > 1 && (
            <div className="seg give-mode" role="radiogroup" aria-label="How to share the coins">
              <label className={mode === 'each' ? 'on' : undefined}>
                <input
                  type="radio"
                  name="give-mode"
                  checked={mode === 'each'}
                  onChange={() => setMode('each')}
                />{' '}
                Each gets this much
              </label>
              <label className={mode === 'split' ? 'on' : undefined}>
                <input
                  type="radio"
                  name="give-mode"
                  checked={mode === 'split'}
                  onChange={() => setMode('split')}
                />{' '}
                Split it between them
              </label>
            </div>
          )}
        </fieldset>

        {msg && (
          <p className={msg.ok ? 'notice small' : 'alert small'} role={msg.ok ? 'status' : 'alert'}>
            {msg.ok ? (
              <>
                <Icon name="check" />{' '}
              </>
            ) : (
              ''
            )}
            {msg.text}
          </p>
        )}
        <div className="row give-actions">
          <button
            type="button"
            className="primary"
            disabled={busy || !ready}
            onClick={() => void give()}
          >
            {busy ? 'Giving…' : picked.size > 1 ? `Give to ${picked.size} characters` : 'Give'}
          </button>
          <button type="button" onClick={onClose}>
            Done
          </button>
          {!busy && !ready && party && party.length > 0 && (
            <span className="muted small" role="note">
              {picked.size === 0
                ? 'Tick who gets it above, then press Give.'
                : 'Add an item or some coins, then press Give.'}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
