'use client';

import { Icon } from '../ui/icon';
import {
  BACKPACK_ITEM_KINDS,
  BackpackResponse,
  COIN_KINDS,
  type Backpack,
  type BackpackItem,
  type BackpackItemKind,
  type BackpackRequest,
  type CoinKind,
} from '@vtt/shared';
import type { MagicItemDef } from '@vtt/game-engine/magic-items';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { ActionTip } from '../combat/action-tip';
import { itemTip } from './item-tip';

const FOLDED_KEY = 'vtt.backpackFolded';

/** The SRD magic items, for the hover cards: a big list, loaded once when a backpack shows. */
let magicPromise: Promise<MagicItemDef[]> | null = null;
function useMagicItems(): MagicItemDef[] | null {
  const [items, setItems] = useState<MagicItemDef[] | null>(null);
  useEffect(() => {
    let live = true;
    (magicPromise ??= import('@vtt/game-engine/magic-items').then((m) => m.MAGIC_ITEMS))
      .then((m) => live && setItems(m))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return items;
}

/**
 * The backpack (owner request 2026-11-22): coins by denomination, up to three attuned magic
 * items, and everything carried, grouped by kind. The owner and the DM side can change it;
 * the server checks every change (no negative coins, at most three attuned items).
 */

export const KIND_TEXT: Record<BackpackItemKind, { icon: string; label: string }> = {
  weapon: { icon: 'swords', label: 'Weapons' },
  armor: { icon: 'shield', label: 'Armor' },
  shield: { icon: 'shield-half', label: 'Shields' },
  magic: { icon: 'sparkles', label: 'Magic items' },
  potion: { icon: 'flask', label: 'Potions' },
  ammo: { icon: 'target', label: 'Ammunition' },
  tool: { icon: 'wrench', label: 'Tools' },
  gear: { icon: 'backpack', label: 'Gear' },
  treasure: { icon: 'gem', label: 'Treasure' },
  other: { icon: 'package', label: 'Other' },
};
const COIN_TEXT: Record<CoinKind, string> = {
  cp: 'Copper',
  sp: 'Silver',
  ep: 'Electrum',
  gp: 'Gold',
  pp: 'Platinum',
};

/**
 * The last backpack seen per character (browser memory only), so opening the tab is as
 * instant as the others; it is fetched again in the background each time (owner request
 * 2026-11-24).
 */
const seen = new Map<string, Backpack>();
const backpackUrl = (campaignId: string, actorId: string) =>
  `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}/backpack`;

/** Fetch a character's backpack ahead of time (when its sheet opens). */
export function prefetchBackpack(campaignId: string, actorId: string): void {
  const url = backpackUrl(campaignId, actorId);
  callGameApi(url)
    .then(({ json }) => seen.set(url, BackpackResponse.parse(json).data.backpack))
    .catch(() => undefined);
}

export function BackpackPanel({
  campaignId,
  actorId,
  canEdit,
  manage = false,
}: {
  campaignId: string;
  actorId: string;
  canEdit: boolean;
  /** The DM side: may change magic items too (players may only equip and attune them). */
  manage?: boolean;
}) {
  const url = backpackUrl(campaignId, actorId);
  const [bag, setBagState] = useState<Backpack | null | undefined>(() => seen.get(url));
  const setBag = useCallback(
    (b: Backpack | null) => {
      if (b) seen.set(url, b);
      // A failed refresh keeps the copy already shown.
      setBagState((cur) => (b === null && cur ? cur : b));
    },
    [url],
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [coinsOpen, setCoinsOpen] = useState(false);
  // Sections the viewer folded away (owner request 2026-12-02), remembered on this device.
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const fold = useCallback((kind: string, shut: boolean) => {
    setFolded((was) => {
      if (was.has(kind) === shut) return was;
      const next = new Set(was);
      if (shut) next.add(kind);
      else next.delete(kind);
      try {
        localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
      } catch {
        // private mode: just not remembered
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let live = true;
    const load = () =>
      callGameApi(url)
        .then(({ json }) => live && setBag(BackpackResponse.parse(json).data.backpack))
        .catch(() => live && setBag(null));
    void load();
    // Loot the DM hands out shows up while the backpack is open (owner request 2026-12-02).
    const timer = window.setInterval(() => void load(), 15_000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [url, setBag]);

  const send = useCallback(
    async (body: BackpackRequest): Promise<boolean> => {
      setBusy(true);
      try {
        const { json } = await callGameApi(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const d = BackpackResponse.parse(json).data;
        setBag(d.backpack);
        setMsg({ ok: true, text: d.message });
        return true;
      } catch (e) {
        setMsg({ ok: false, text: describeFailure(e) });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [url, setBag],
  );

  if (bag === undefined) return <p className="muted small">Opening the backpack…</p>;
  if (bag === null) {
    return (
      <p className="alert small" role="alert">
        Could not open the backpack. Try again shortly.
      </p>
    );
  }

  const attuned = bag.items.filter((i) => i.attuned);
  const groups = BACKPACK_ITEM_KINDS.map((k) => ({
    kind: k,
    items: bag.items.filter((i) => i.kind === k),
  })).filter((g) => g.items.length > 0);
  const totalGp =
    (bag.purse.cp +
      bag.purse.sp * 10 +
      bag.purse.ep * 50 +
      bag.purse.gp * 100 +
      bag.purse.pp * 1000) /
    100;

  return (
    <div className="backpack" data-testid="backpack">
      <section className="sheet-box backpack-coins" aria-labelledby="coins-h">
        <div className="sheet-box-head">
          <h3 id="coins-h">Coins</h3>
          <span className="muted small">
            ≈ {totalGp.toLocaleString(undefined, { maximumFractionDigits: 2 })} GP in all
          </span>
          {canEdit && (
            <button
              type="button"
              className="link-button small"
              aria-expanded={coinsOpen}
              onClick={() => setCoinsOpen((o) => !o)}
            >
              {coinsOpen ? 'Close' : '± Add or spend'}
            </button>
          )}
        </div>
        <div className="coin-row">
          {COIN_KINDS.map((k) => (
            <div key={k} className={`coin coin-${k}`} title={COIN_TEXT[k]}>
              <span className="coin-label">{k.toUpperCase()}</span>
              <span className="coin-value">{bag.purse[k].toLocaleString()}</span>
            </div>
          ))}
        </div>
        {coinsOpen && canEdit && (
          <CoinForm busy={busy} onSend={(delta) => send({ op: 'coins', delta })} />
        )}
      </section>

      <section className="sheet-box" aria-labelledby="attune-h">
        <div className="sheet-box-head">
          <h3 id="attune-h">Magic item attunement</h3>
          <span className="muted small">
            {attuned.length} / {bag.attuneMax}
          </span>
        </div>
        <ul className="attune-slots">
          {Array.from({ length: bag.attuneMax }, (_, n) => {
            const it = attuned[n];
            return (
              <li key={n} className={it ? 'filled' : undefined}>
                <span className="diamond" aria-hidden="true" />
                {it ? it.name : <span className="muted">Empty slot</span>}
              </li>
            );
          })}
        </ul>
      </section>

      {msg && (
        <p className={msg.ok ? 'notice small' : 'alert small'} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}

      <section className="sheet-box" aria-labelledby="items-h">
        <div className="sheet-box-head">
          <h3 id="items-h">Equipment</h3>
          <span className="muted small">
            {bag.items.reduce((n, i) => n + i.quantity, 0)} things carried
          </span>
          {canEdit && !adding && (
            <button type="button" className="small" onClick={() => setAdding(true)}>
              <Icon name="plus" /> Add item
            </button>
          )}
        </div>
        {adding && canEdit && (
          <AddItem
            busy={busy}
            onCancel={() => setAdding(false)}
            onAdd={async (item) => {
              if (await send({ op: 'add', item })) setAdding(false);
            }}
          />
        )}
        {groups.length === 0 && !adding && (
          <p className="muted small">
            The backpack is empty.{canEdit ? ' Add armor, weapons, magic items or loot.' : ''}
          </p>
        )}
        {groups.map((g) => (
          <details
            key={g.kind}
            className={`backpack-group kind-${g.kind}`}
            open={!folded.has(g.kind)}
            onToggle={(e) => fold(g.kind, !(e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary className="backpack-group-head">
              <span className="backpack-group-icon" aria-hidden="true">
                <Icon name={KIND_TEXT[g.kind].icon} />
              </span>
              <span className="backpack-group-label">{KIND_TEXT[g.kind].label}</span>
              <span className="backpack-group-count">
                {g.items.reduce((n, i) => n + i.quantity, 0)}
              </span>
              <span className="backpack-group-chev" aria-hidden="true" />
            </summary>
            <ul className="plain backpack-items">
              {g.items.map((i) => (
                <ItemRow
                  key={i.id}
                  item={i}
                  canEdit={canEdit}
                  manage={manage}
                  busy={busy}
                  attuneFull={attuned.length >= bag.attuneMax}
                  onChange={(changes) => send({ op: 'update', id: i.id, changes })}
                  onRemove={() => {
                    if (window.confirm(`Take ${i.name} out of the backpack?`)) {
                      void send({ op: 'remove', id: i.id });
                    }
                  }}
                />
              ))}
            </ul>
          </details>
        ))}
      </section>
    </div>
  );
}

function ItemRow({
  item: i,
  canEdit,
  manage,
  busy,
  attuneFull,
  onChange,
  onRemove,
}: {
  item: BackpackItem;
  canEdit: boolean;
  manage: boolean;
  busy: boolean;
  attuneFull: boolean;
  onChange: (changes: Partial<Omit<BackpackItem, 'id'>>) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wearable = ['weapon', 'armor', 'shield', 'magic'].includes(i.kind);
  // What it is, on hovering its name (owner request 2026-12-02).
  const tip = itemTip(i, useMagicItems());
  // A magic item is the DM's: its player may only equip and attune it (the server agrees).
  const magic = i.kind === 'magic';
  const editable = canEdit && (!magic || manage);
  return (
    <li className={`backpack-item${i.equipped ? ' is-equipped' : ''}`}>
      <div className="backpack-line">
        {editable ? (
          <span className="qty-stepper">
            <button
              type="button"
              aria-label={`One less ${i.name}`}
              disabled={busy || i.quantity <= 0}
              onClick={() => void onChange({ quantity: i.quantity - 1 })}
            >
              −
            </button>
            <span className="qty">{i.quantity}</span>
            <button
              type="button"
              aria-label={`One more ${i.name}`}
              disabled={busy}
              onClick={() => void onChange({ quantity: i.quantity + 1 })}
            >
              +
            </button>
          </span>
        ) : (
          <span className="qty">{i.quantity}×</span>
        )}
        {(() => {
          const name = (
            <button
              type="button"
              className={`backpack-name link-button${tip ? ' has-tip' : ''}`}
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              {i.name}
            </button>
          );
          return tip ? <ActionTip info={tip}>{name}</ActionTip> : name;
        })()}
        <span className="backpack-tags">
          {i.equipped && <span className="chip chip-accent">Equipped</span>}
          {i.attuned && <span className="chip chip-magic">Attuned</span>}
        </span>
        {canEdit && wearable && (
          <button
            type="button"
            className="small"
            disabled={busy}
            onClick={() => void onChange({ equipped: !i.equipped })}
          >
            {i.equipped ? 'Unequip' : 'Equip'}
          </button>
        )}
        {canEdit && magic && (
          <button
            type="button"
            className="small"
            disabled={busy || (!i.attuned && attuneFull)}
            title={!i.attuned && attuneFull ? 'All attunement slots are full' : undefined}
            onClick={() => void onChange({ attuned: !i.attuned })}
          >
            {i.attuned ? 'Unattune' : 'Attune'}
          </button>
        )}
      </div>
      {open && (
        <div className="backpack-detail">
          {i.notes && <p className="small">{i.notes}</p>}
          <p className="muted small">
            <Icon name={KIND_TEXT[i.kind].icon} /> {KIND_TEXT[i.kind].label}
            {i.weightLb !== null ? ` · ${i.weightLb} lb each` : ''}
            {i.valueCp !== null ? ` · worth ${formatCp(i.valueCp)} each` : ''}
          </p>
          {canEdit && !editable && (
            <p className="muted small">
              <Icon name="lock" /> Magic items cannot be changed. Ask the DM.
            </p>
          )}
          {editable && (
            <ItemEditor
              item={i}
              busy={busy}
              attuneFull={attuneFull}
              onSave={async (c) => {
                if (await onChange(c)) setOpen(false);
              }}
              onRemove={onRemove}
            />
          )}
        </div>
      )}
    </li>
  );
}

function ItemEditor({
  item,
  busy,
  attuneFull,
  onSave,
  onRemove,
}: {
  item: BackpackItem;
  busy: boolean;
  attuneFull: boolean;
  onSave: (c: Partial<Omit<BackpackItem, 'id'>>) => Promise<void>;
  onRemove: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [kind, setKind] = useState<BackpackItemKind>(item.kind);
  const [notes, setNotes] = useState(item.notes);
  const [attuned, setAttuned] = useState(item.attuned);
  const [value, setValue] = useState(item.valueCp === null ? '' : String(item.valueCp / 100));
  const valueCp = value.trim() === '' ? null : Math.round(Number(value) * 100);
  return (
    <form
      className="backpack-form"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({
          name: name.trim(),
          kind,
          notes,
          attuned,
          valueCp: valueCp !== null && Number.isFinite(valueCp) && valueCp >= 0 ? valueCp : null,
        });
      }}
    >
      <label className="field">
        <span>Name</span>
        <input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Kind</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as BackpackItemKind)}>
          {BACKPACK_ITEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_TEXT[k].label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Value each (GP, optional)</span>
        <input
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="e.g. 15"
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
      <label className="check small">
        <input
          type="checkbox"
          checked={attuned}
          disabled={!attuned && attuneFull && !item.attuned}
          onChange={(e) => setAttuned(e.target.checked)}
        />{' '}
        Attuned{!item.attuned && attuneFull ? ' (all 3 slots are full)' : ''}
      </label>
      <div className="row">
        <button type="submit" className="primary small" disabled={busy || !name.trim()}>
          Save
        </button>
        <button type="button" className="danger small" disabled={busy} onClick={onRemove}>
          <Icon name="trash" /> Remove
        </button>
      </div>
    </form>
  );
}

function AddItem({
  busy,
  onAdd,
  onCancel,
}: {
  busy: boolean;
  onAdd: (item: {
    name: string;
    kind?: BackpackItemKind;
    quantity: number;
    notes: string;
    attuned: boolean;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<BackpackItemKind | ''>('');
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');
  const [attuned, setAttuned] = useState(false);
  return (
    <form
      className="backpack-form backpack-add"
      onSubmit={(e) => {
        e.preventDefault();
        void onAdd({
          name: name.trim(),
          ...(kind ? { kind } : {}),
          quantity: qty,
          notes,
          attuned,
        });
      }}
    >
      <label className="field">
        <span>Item</span>
        <input
          autoFocus
          value={name}
          maxLength={120}
          required
          placeholder="Potion of Healing, +1 Shield, Rope…"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Kind</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as BackpackItemKind | '')}>
          <option value="">Guess from the name</option>
          {BACKPACK_ITEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_TEXT[k].label}
            </option>
          ))}
        </select>
      </label>
      <label className="field backpack-qty">
        <span>How many</span>
        <input
          type="number"
          min={1}
          max={9999}
          value={qty}
          onChange={(e) => setQty(Math.max(1, Math.min(9999, Number(e.target.value) || 1)))}
        />
      </label>
      <label className="field backpack-notes">
        <span>Notes (optional)</span>
        <textarea
          value={notes}
          maxLength={2000}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <label className="check small">
        <input type="checkbox" checked={attuned} onChange={(e) => setAttuned(e.target.checked)} />{' '}
        Attuned magic item
      </label>
      <div className="row">
        <button type="submit" className="primary small" disabled={busy || !name.trim()}>
          <Icon name="plus" /> Put in the backpack
        </button>
        <button type="button" className="small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CoinForm({
  busy,
  onSend,
}: {
  busy: boolean;
  onSend: (delta: Partial<Record<CoinKind, number>>) => Promise<boolean>;
}) {
  const [amounts, setAmounts] = useState<Record<CoinKind, string>>({
    cp: '',
    sp: '',
    ep: '',
    gp: '',
    pp: '',
  });
  const delta = (sign: 1 | -1) => {
    const out: Partial<Record<CoinKind, number>> = {};
    for (const k of COIN_KINDS) {
      const n = Math.floor(Number(amounts[k]));
      if (Number.isFinite(n) && n > 0) out[k] = sign * n;
    }
    return out;
  };
  const empty = Object.keys(delta(1)).length === 0;
  const go = async (sign: 1 | -1) => {
    if (await onSend(delta(sign))) setAmounts({ cp: '', sp: '', ep: '', gp: '', pp: '' });
  };
  return (
    <div className="coin-form">
      <div className="coin-row">
        {COIN_KINDS.map((k) => (
          <label key={k} className="coin coin-input">
            <span className="coin-label">{k.toUpperCase()}</span>
            <input
              inputMode="numeric"
              aria-label={`${COIN_TEXT[k]} pieces`}
              value={amounts[k]}
              placeholder="0"
              onChange={(e) =>
                setAmounts((a) => ({ ...a, [k]: e.target.value.replace(/[^\d]/g, '') }))
              }
            />
          </label>
        ))}
      </div>
      <div className="row">
        <button
          type="button"
          className="primary small"
          disabled={busy || empty}
          onClick={() => void go(1)}
        >
          <Icon name="plus" /> Add to purse
        </button>
        <button
          type="button"
          className="small"
          disabled={busy || empty}
          onClick={() => void go(-1)}
        >
          − Spend
        </button>
      </div>
    </div>
  );
}

export function formatCp(cp: number): string {
  if (cp % 100 === 0) return `${cp / 100} GP`;
  if (cp % 10 === 0) return `${cp / 10} SP`;
  return `${cp} CP`;
}
