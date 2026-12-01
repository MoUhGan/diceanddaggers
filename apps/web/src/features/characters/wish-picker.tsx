'use client';

import { Icon } from '../ui/icon';
import type { MagicItemDef } from '@vtt/game-engine/magic-items';
import {
  MAX_WISHES,
  WishListResponse,
  type Wish,
  type WishSetRequest,
  type WishStatus,
} from '@vtt/shared';
import { useEffect, useMemo, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * Magic item wishes (owner request 2026-11-22). Optional: a player picks up to three SRD
 * magic items or writes their own idea, with why their character wants it. The DM sees them
 * and marks each one planned or not for this campaign; the AI story builder can use them.
 * Nobody else sees a character's wishes.
 */

const RARITY_ORDER = ['common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'];
const CATEGORY_TEXT: Record<string, string> = {
  armor: 'Armor',
  weapon: 'Weapon',
  'wondrous item': 'Wondrous item',
  ring: 'Ring',
  rod: 'Rod',
  staff: 'Staff',
  wand: 'Wand',
  potion: 'Potion',
  scroll: 'Scroll',
};
const STATUS_TEXT: Record<WishStatus, string> = {
  new: 'Waiting for the DM',
  planned: 'The DM is planning it',
  declined: 'Not this campaign',
};

type Draft = { id?: string; srdItemId: string | null; wish: string; reason: string };

/** The SRD list is big: it loads only when someone opens the search. */
let itemsPromise: Promise<MagicItemDef[]> | null = null;
const loadItems = () =>
  (itemsPromise ??= import('@vtt/game-engine/magic-items').then((m) => m.MAGIC_ITEMS));

export function WishPicker({
  campaignId,
  actorId,
  mode,
}: {
  campaignId: string;
  actorId: string;
  /** owner: pick and edit; dm: read and mark; read: just read. */
  mode: 'owner' | 'dm' | 'read';
}) {
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}/wishes`;
  const [saved, setSaved] = useState<Wish[] | null | undefined>(undefined);
  const [draft, setDraft] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState<'search' | 'idea' | null>(null);

  useEffect(() => {
    let live = true;
    callGameApi(url)
      .then(({ json }) => {
        if (!live) return;
        const w = WishListResponse.parse(json).data.wishes;
        setSaved(w);
        setDraft(w.map(({ id, srdItemId, wish, reason }) => ({ id, srdItemId, wish, reason })));
      })
      .catch(() => live && setSaved(null));
    return () => {
      live = false;
    };
  }, [url]);

  const dirty =
    !!saved &&
    JSON.stringify(draft) !==
      JSON.stringify(
        saved.map(({ id, srdItemId, wish, reason }) => ({ id, srdItemId, wish, reason })),
      );

  const save = async (next = draft) => {
    setBusy(true);
    setMsg(null);
    try {
      const body: WishSetRequest = {
        wishes: next.map((d) => ({
          ...(d.id ? { id: d.id } : {}),
          srdItemId: d.srdItemId,
          wish: d.wish.trim(),
          reason: d.reason.trim(),
        })),
      };
      const { json } = await callGameApi(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const w = WishListResponse.parse(json).data.wishes;
      setSaved(w);
      setDraft(w.map(({ id, srdItemId, wish, reason }) => ({ id, srdItemId, wish, reason })));
      setMsg({ ok: true, text: 'Wishes saved. The DM can see them; other players cannot.' });
    } catch (e) {
      setMsg({ ok: false, text: describeFailure(e) });
    } finally {
      setBusy(false);
    }
  };

  const mark = async (wishId: string, status: WishStatus) => {
    setBusy(true);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/wishes/${encodeURIComponent(wishId)}/status`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status }),
        },
      );
      setSaved(WishListResponse.parse(json).data.wishes);
    } catch (e) {
      setMsg({ ok: false, text: describeFailure(e) });
    } finally {
      setBusy(false);
    }
  };

  if (saved === undefined) return <p className="muted small">Loading wishes…</p>;
  if (saved === null) {
    return (
      <p className="alert small" role="alert">
        Could not load the wishes. Try again shortly.
      </p>
    );
  }

  if (mode !== 'owner') {
    if (saved.length === 0) return <p className="muted small">No magic item wishes.</p>;
    return (
      <ul className="plain wish-list">
        {saved.map((w) => (
          <li key={w.id} className={`wish-card wish-${w.status}`}>
            <div className="wish-head">
              <strong>
                <Icon name={w.srdItemId ? 'sparkles' : 'thought'} /> {w.wish}
              </strong>
              <span className="chip">{STATUS_TEXT[w.status]}</span>
            </div>
            {w.reason && <p className="small">Why: {w.reason}</p>}
            {mode === 'dm' && (
              <div className="row wish-marks">
                <button
                  type="button"
                  className="small"
                  disabled={busy || w.status === 'planned'}
                  onClick={() => void mark(w.id, 'planned')}
                >
                  <Icon name="check" /> Planned
                </button>
                <button
                  type="button"
                  className="small"
                  disabled={busy || w.status === 'declined'}
                  onClick={() => void mark(w.id, 'declined')}
                >
                  <Icon name="x" /> Not this campaign
                </button>
                {w.status !== 'new' && (
                  <button
                    type="button"
                    className="link-button small"
                    disabled={busy}
                    onClick={() => void mark(w.id, 'new')}
                  >
                    Undo
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  const statusOf = (d: Draft) => saved.find((s) => s.id === d.id)?.status;
  const full = draft.length >= MAX_WISHES;

  return (
    <div className="wish-picker stack">
      {draft.length > 0 && (
        <ul className="plain wish-list">
          {draft.map((d, i) => {
            const st = statusOf(d);
            return (
              <li key={d.id ?? `new-${i}`} className={`wish-card${st ? ` wish-${st}` : ''}`}>
                <div className="wish-head">
                  <strong>
                    <Icon name={d.srdItemId ? 'sparkles' : 'thought'} /> {d.wish}
                  </strong>
                  {st && <span className="chip">{STATUS_TEXT[st]}</span>}
                  <button
                    type="button"
                    className="link-button small"
                    aria-label={`Remove the wish ${d.wish}`}
                    onClick={() => setDraft(draft.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                </div>
                <label className="field">
                  <span>Why does your character want it? (optional)</span>
                  <input
                    value={d.reason}
                    maxLength={500}
                    placeholder="It belonged to my mentor… I want to fly…"
                    onChange={(e) =>
                      setDraft(
                        draft.map((x, j) => (j === i ? { ...x, reason: e.target.value } : x)),
                      )
                    }
                  />
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {!full && !adding && (
        <div className="row">
          <button type="button" onClick={() => setAdding('search')}>
            <Icon name="search" /> Search magic items
          </button>
          <button type="button" onClick={() => setAdding('idea')}>
            <Icon name="thought" /> Write my own idea
          </button>
        </div>
      )}
      {full && (
        <p className="muted small">That is the most ({MAX_WISHES}). Remove one to add another.</p>
      )}

      {adding === 'search' && (
        <ItemSearch
          taken={new Set(draft.flatMap((d) => (d.srdItemId ? [d.srdItemId] : [])))}
          onPick={(it) => {
            setDraft([...draft, { srdItemId: it.id, wish: it.name, reason: '' }]);
            setAdding(null);
          }}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === 'idea' && (
        <IdeaForm
          onAdd={(wish) => {
            setDraft([...draft, { srdItemId: null, wish, reason: '' }]);
            setAdding(null);
          }}
          onClose={() => setAdding(null)}
        />
      )}

      {(dirty || msg) && (
        <div className="row">
          {dirty && (
            <button
              type="button"
              className="primary"
              disabled={busy || draft.some((d) => !d.wish.trim())}
              onClick={() => void save()}
            >
              {busy ? (
                'Saving…'
              ) : (
                <>
                  <Icon name="save" /> Save wishes
                </>
              )}
            </button>
          )}
          {msg && (
            <span
              className={msg.ok ? 'small ok-text' : 'alert small'}
              role={msg.ok ? 'status' : 'alert'}
            >
              {msg.text}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function IdeaForm({ onAdd, onClose }: { onAdd: (wish: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  return (
    <form
      className="wish-idea"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onAdd(text.trim());
      }}
    >
      <label className="field">
        <span>Your idea, in your own words</span>
        <input
          autoFocus
          value={text}
          maxLength={200}
          placeholder="Something to help me sneak · a sword that glows · my family's lost heirloom"
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="muted small">
        It can be vague: the DM (or the AI story helper) turns it into a real magic item.
      </p>
      <div className="row">
        <button type="submit" className="primary small" disabled={!text.trim()}>
          <Icon name="plus" /> Add this wish
        </button>
        <button type="button" className="small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ItemSearch({
  taken,
  onPick,
  onClose,
}: {
  taken: ReadonlySet<string>;
  onPick: (it: MagicItemDef) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<MagicItemDef[] | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [rarity, setRarity] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadItems().then((x) => live && setItems(x));
    return () => {
      live = false;
    };
  }, []);

  const shown = useMemo(() => {
    if (!items) return [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter(
      (it) =>
        (!category || it.category === category) &&
        (!rarity || it.rarities.includes(rarity as MagicItemDef['rarities'][number])) &&
        words.every((w) => `${it.name} ${it.type}`.toLowerCase().includes(w)),
    );
  }, [items, q, category, rarity]);

  return (
    <section className="wish-search" aria-label="Search magic items">
      <div className="wish-search-bar">
        <input
          autoFocus
          type="search"
          aria-label="Search by name"
          placeholder="Search: cloak, boots, flying, +1…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select aria-label="Kind" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Any kind</option>
          {Object.entries(CATEGORY_TEXT).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select aria-label="Rarity" value={rarity} onChange={(e) => setRarity(e.target.value)}>
          <option value="">Any rarity</option>
          {RARITY_ORDER.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </div>
      {!items ? (
        <p className="muted small">Opening the list of magic items…</p>
      ) : (
        <>
          <p className="muted small">
            {shown.length} of {items.length} magic items from the SRD 5.2.1. Lower rarities are
            easier for a DM to say yes to.
          </p>
          <ul className="plain wish-results">
            {shown.slice(0, 60).map((it) => (
              <li key={it.id} className={open === it.id ? 'open' : undefined}>
                <div className="wish-result-line">
                  <button
                    type="button"
                    className="link-button wish-result-name"
                    aria-expanded={open === it.id}
                    onClick={() => setOpen(open === it.id ? null : it.id)}
                  >
                    {it.name}
                  </button>
                  <span className="muted small">{CATEGORY_TEXT[it.category] ?? it.category}</span>
                  <span className={`chip rarity-${it.rarities[0]?.replace(' ', '-')}`}>
                    {it.rarities.join(' / ')}
                  </span>
                  {it.attunement && <span className="chip">attunement</span>}
                  <button
                    type="button"
                    className="small primary"
                    disabled={taken.has(it.id)}
                    onClick={() => onPick(it)}
                  >
                    {taken.has(it.id) ? (
                      'Wished'
                    ) : (
                      <>
                        <Icon name="plus" /> Wish for this
                      </>
                    )}
                  </button>
                </div>
                {open === it.id && (
                  <div className="wish-result-text small">
                    <p className="muted">
                      {it.type}
                      {it.attunementNote ? ` (attunement ${it.attunementNote})` : ''}
                    </p>
                    {it.description.split('\n').map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {shown.length > 60 && (
            <p className="muted small">Showing the first 60. Type more to narrow it down.</p>
          )}
        </>
      )}
    </section>
  );
}
