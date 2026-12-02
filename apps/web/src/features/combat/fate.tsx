'use client';

import { Icon } from '../ui/icon';
import { obituaryTitle } from '@vtt/game-engine';
import { MemorialResponse, type CombatView, type DeathRecord } from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * Life and death at the table (owner requests 2026-11-20):
 * - moments everyone sees when a character dies, becomes stable or gets back up;
 * - the obituary card (an epic title, funny details) and the Memorial list;
 * - the end of a fight: the DM's choices when it is decided, and the ending everyone sees.
 * Everything here shows what the server already sent this viewer.
 */

type Command = (
  type: string,
  payload: unknown,
  expectedVersion?: number,
) => Promise<{ ok: boolean; message?: string }>;

/** The campaign's Memorial (newest first); `reload` fetches it again. */
export function useMemorial(campaignId: string) {
  const [deaths, setDeaths] = useState<DeathRecord[] | null>(null);
  const reload = useCallback(async () => {
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/memorial`,
      );
      const list = MemorialResponse.parse(json).data;
      setDeaths(list);
      return list;
    } catch {
      setDeaths((d) => d ?? []);
      return null;
    }
  }, [campaignId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { deaths, reload, setDeaths };
}

const causeText = (d: DeathRecord): string => {
  const by = d.details.killedBy;
  const hit = [
    d.details.weapon,
    d.details.damage ? `${d.details.damage} ${d.details.damageType ?? ''}`.trim() : null,
  ]
    .filter(Boolean)
    .join(', ');
  if (d.cause === 'massive')
    return `Struck down in a single blow${by ? ` by ${by}` : ''}${hit ? ` (${hit})` : ''}.`;
  if (d.cause === 'damage')
    return `Struck while down${by ? ` by ${by}` : ''}${hit ? ` (${hit})` : ''}.`;
  return `Fell${by ? ` to ${by}` : ''}${hit ? ` (${hit})` : ''}, and did not get back up.`;
};

/** The obituary: parchment, an epic title, the facts and the funny line. */
export function ObituaryCard({
  d,
  canEdit,
  onSaved,
}: {
  d: DeathRecord;
  /** DM: write the last words. */
  canEdit?: { campaignId: string } | undefined;
  onSaved?: ((d: DeathRecord) => void) | undefined;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!canEdit || editing === null) return;
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(canEdit.campaignId)}/memorial/${d.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ lastWords: editing }),
        },
      );
      onSaved?.((json as { data: DeathRecord }).data);
      setEditing(null);
      setError(null);
    } catch (e) {
      setError(describeFailure(e));
    }
  };
  return (
    <article className="obituary" aria-label={`Obituary of ${d.name}`}>
      <p className="obituary-rip" aria-hidden="true">
        <Icon name="cross" />
      </p>
      <h2 className="obituary-title">
        {obituaryTitle(d.name, d.details.classLabel ?? null, d.details.level ?? null)}
      </h2>
      {d.details.round ? (
        <p className="obituary-meta">Fell in round {d.details.round} of the battle</p>
      ) : null}
      <dl className="obituary-facts">
        <dt>Cause of death</dt>
        <dd>{causeText(d)}</dd>
        <dt>In memoriam</dt>
        <dd className="obituary-funny">{d.funnyLine}</dd>
        {(d.lastWords || canEdit) && <dt>Last words</dt>}
        {editing !== null ? (
          <dd className="row">
            <input
              value={editing}
              maxLength={300}
              autoFocus
              aria-label="Last words"
              onChange={(e) => setEditing(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void save()}
            />
            <button type="button" onClick={() => void save()}>
              Save
            </button>
          </dd>
        ) : d.lastWords ? (
          <dd>
            “{d.lastWords}”{' '}
            {canEdit && (
              <button
                type="button"
                className="link-button small"
                onClick={() => setEditing(d.lastWords)}
              >
                <Icon name="pen" />
              </button>
            )}
          </dd>
        ) : canEdit ? (
          <dd>
            <button type="button" className="link-button small" onClick={() => setEditing('')}>
              <Icon name="pen" /> Write their last words
            </button>
          </dd>
        ) : null}
      </dl>
      {d.revivedAt && (
        <p className="obituary-revived">
          <Icon name="sparkles" /> Came back from death{d.revivedHow ? ` (${d.revivedHow})` : ''}.
        </p>
      )}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}
    </article>
  );
}

type Moment =
  | { key: number; kind: 'dead'; id: string; name: string; mine: boolean }
  | {
      key: number;
      kind: 'stable' | 'up' | 'returned';
      id: string;
      name: string;
      mine: boolean;
      hp: number | null;
      active: boolean;
    };

/**
 * Watches the combat for a character dying, becoming stable or getting back up, and shows
 * the moment to everyone (the first load never triggers one).
 */
export function FateMoments({
  combat,
  campaignId,
  canManage,
}: {
  combat: CombatView | null;
  campaignId: string;
  canManage: boolean;
}) {
  const last = useRef<Map<string, { s: number; f: number; down: boolean }> | null>(null);
  const [queue, setQueue] = useState<Moment[]>([]);
  const counter = useRef(0);
  useEffect(() => {
    const now = new Map<string, { s: number; f: number; down: boolean }>();
    // Only player characters have death saves; "down" = at 0 HP with saves showing.
    for (const c of combat?.combatants ?? []) {
      now.set(c.id, {
        s: c.deathSaves?.successes ?? 0,
        f: c.deathSaves?.failures ?? 0,
        down: c.deathSaves !== null,
      });
    }
    const before = last.current;
    last.current = now;
    if (!before || !combat) return;
    const add: Moment[] = [];
    for (const c of combat.combatants) {
      const was = before.get(c.id);
      const is = now.get(c.id);
      if (!was || !is) continue;
      const base = { id: c.id, name: c.name, mine: c.isMine };
      if (is.f >= 3 && was.f < 3) add.push({ key: ++counter.current, kind: 'dead', ...base });
      else if (is.s >= 3 && was.s < 3 && is.f < 3)
        add.push({ key: ++counter.current, kind: 'stable', ...base, hp: null, active: false });
      else if (was.down && !is.down && c.deathSaves === null) {
        add.push({
          key: ++counter.current,
          kind: was.f >= 3 ? 'returned' : 'up',
          ...base,
          hp: c.hp?.current ?? null,
          active: combat.activeCombatantId === c.id,
        });
      }
    }
    if (add.length) setQueue((q) => [...q, ...add]);
  }, [combat]);

  const m = queue[0];
  const close = () => setQueue((q) => q.slice(1));
  if (!m) return null;
  if (m.kind === 'dead') {
    return (
      <DeathScreen
        key={m.key}
        name={m.name}
        mine={m.mine}
        campaignId={campaignId}
        canManage={canManage}
        onClose={close}
      />
    );
  }
  const text =
    m.kind === 'stable'
      ? {
          title: `${m.name} is stable`,
          sub: 'Unconscious, but no longer dying. They wake with 1 HP after 1d4 hours.',
          tone: 'calm',
        }
      : m.kind === 'returned'
        ? {
            title: `${m.name} returns from death!`,
            sub: `Back with ${m.hp ?? 1} HP.`,
            tone: 'gold',
          }
        : {
            title: 'BACK FROM THE BRINK!',
            sub:
              m.mine && m.active
                ? "You're alive! It's still your turn. You're on the ground: standing up costs half your movement."
                : `${m.name} is back up${m.hp !== null ? ` with ${m.hp} HP` : ''}!`,
            tone: 'gold',
          };
  return (
    <div className="notice-backdrop fate-light" onClick={close}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={text.title}
        className={`fate-moment fate-${text.tone}`}
        onClick={(e) => e.stopPropagation()}
      >
        <strong className="fate-title">{text.title}</strong>
        <p>{text.sub}</p>
        <button type="button" className="notice-x" aria-label="Close" autoFocus onClick={close}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}

/** A character died: the dark moment, the obituary, and (for its player) what now. */
function DeathScreen({
  name,
  mine,
  campaignId,
  canManage,
  onClose,
}: {
  name: string;
  mine: boolean;
  campaignId: string;
  canManage: boolean;
  onClose: () => void;
}) {
  const { reload } = useMemorial(campaignId);
  const [d, setD] = useState<DeathRecord | null>(null);
  useEffect(() => {
    let live = true;
    let tries = 0;
    const look = async () => {
      const list = await reload();
      const found = list?.find((x) => x.name === name && !x.revivedAt) ?? null;
      if (!live) return;
      if (found) setD(found);
      else if (tries++ < 4) setTimeout(() => void look(), 700);
    };
    void look();
    return () => {
      live = false;
    };
  }, [name, reload]);
  return (
    <div
      className="death-screen"
      role="alertdialog"
      aria-modal="true"
      aria-label={`${name} has died`}
    >
      <div className="death-inner">
        <p className="death-headline">{mine ? 'You have died.' : `${name} has died.`}</p>
        {d ? (
          <ObituaryCard d={d} canEdit={canManage ? { campaignId } : undefined} onSaved={setD} />
        ) : (
          <p className="muted">The bards are writing…</p>
        )}
        {mine ? (
          <div className="death-next">
            <strong>What now?</strong>
            <div className="row">
              <button type="button" className="primary" onClick={onClose}>
                <Icon name="eye" /> Watch the table
              </button>
              <Link
                className="button-link"
                href={`/campaigns/${encodeURIComponent(campaignId)}/characters`}
              >
                <Icon name="plus" /> Roll a new character
              </Link>
              <button type="button" onClick={onClose} title="The DM may still bring you back">
                <Icon name="hand-heart" /> Wait for a miracle
              </button>
            </div>
            <p className="small muted">
              You can keep watching, chatting and cheering. Only the DM can bring you back.
            </p>
          </div>
        ) : (
          <button type="button" className="primary" onClick={onClose}>
            Pay respects and continue
          </button>
        )}
      </div>
    </div>
  );
}

type Aftermath = NonNullable<CombatView['aftermath']>;
const AFTERMATH_TEXT: Record<Aftermath, { icon: string; title: string; sub: string }> = {
  victory: { icon: 'trophy', title: 'Victory!', sub: 'The enemies are defeated.' },
  captured: {
    icon: 'link',
    title: 'Captured',
    sub: 'The heroes wake up in chains, prisoners of their enemies…',
  },
  robbed: {
    icon: 'coins',
    title: 'Robbed and left for dead',
    sub: 'Hours later the heroes wake, bruised, with their purses empty…',
  },
  tpk: {
    icon: 'cross',
    title: 'And so the tale ends',
    sub: 'Here the story of these heroes comes to its close.',
  },
  enemies_fled: {
    icon: 'rabbit',
    title: 'The enemies flee!',
    sub: 'They scatter and run. The fight is over.',
  },
  surrendered: {
    icon: 'flag-white',
    title: 'They surrender',
    sub: 'The enemies throw down their weapons.',
  },
  peace: {
    icon: 'handshake',
    title: 'Peace is made',
    sub: 'Weapons are lowered. The talking starts.',
  },
  heroes_fled: {
    icon: 'wind',
    title: 'The heroes escape!',
    sub: 'They live to fight another day.',
  },
  ended: { icon: 'flag', title: 'The fight is over', sub: '' },
};

/** Endings the DM can choose at any time (owner request 2026-11-20). */
export const END_ANY_TIME = [
  ['enemies_fled', 'rabbit', 'The enemies fled', 'They run away; the heroes hold the field.'],
  ['surrendered', 'flag-white', 'They surrendered', 'The enemies give up (prisoners, questions…).'],
  ['peace', 'handshake', 'We made peace', 'Both sides stop; time to talk.'],
  ['heroes_fled', 'wind', 'The heroes got away', 'The party escapes the fight.'],
  ['ended', 'flag', 'Just end it', 'No story moment: the fight is simply over.'],
] as const;

const FALLEN_CHOICES = [
  ['captured', 'link', 'Captured', 'The fight ends. The dying wake up in chains with 1 HP.'],
  [
    'robbed',
    'coins',
    'Robbed and left for dead',
    'The fight ends. The dying wake later with 1 HP and empty pockets.',
  ],
  ['rescue', 'shield', 'Rescue arrives', 'The fight goes on: pick who comes to help.'],
  ['divine', 'sparkles', 'Divine intervention', 'Pick a fallen hero: they rise with 1 HP.'],
  ['tpk', 'cross', 'This is the end', 'The fight ends with an epilogue. The campaign stays saved.'],
  ['keep', 'swords', 'Keep fighting', 'Turns go on (the enemies may finish off the dying).'],
] as const;

/**
 * The fight is decided: the DM chooses what happens (players see that the DM is deciding);
 * once it ended, everyone sees the ending until the DM closes the fight.
 */
export function FightEnd({
  combat,
  campaignId,
  command,
  onRescue,
}: {
  combat: CombatView | null;
  campaignId: string;
  command: Command;
  /** "Rescue arrives": the table opens the Combat tab at "+ Add to combat". */
  onRescue?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  /** A player put the "waiting for the DM" pop-up away (back to the small pill at the top). */
  const [waitTucked, setWaitTucked] = useState<string | null>(null);
  // Once the DM has decided (or the fight goes on), the next decision pops up again.
  const outcomeOpen = !!combat?.outcomeOpen;
  useEffect(() => {
    if (!outcomeOpen) setWaitTucked(null);
  }, [outcomeOpen]);
  const [busy, setBusy] = useState(false);
  /** "Divine intervention": the DM picks which fallen hero rises. */
  const [divine, setDivine] = useState(false);
  const { deaths, reload } = useMemorial(campaignId);
  const aftermath = combat?.aftermath ?? null;
  useEffect(() => {
    if (aftermath === 'tpk') void reload();
  }, [aftermath, reload]);
  if (!combat) return null;
  const manage = combat.canManage;
  const act = async (payload: unknown) => {
    setBusy(true);
    try {
      const r = await command('combat.act', payload);
      setError(r.ok ? null : (r.message ?? 'That did not work.'));
      return r.ok;
    } finally {
      setBusy(false);
    }
  };
  const choose = async (choice: (typeof FALLEN_CHOICES)[number][0]) => {
    if (choice === 'divine') {
      setError(null);
      setDivine(true);
      return;
    }
    const ok = await act({ action: 'outcome', choice });
    if (ok && choice === 'rescue') onRescue?.();
  };
  const heroes = combat.combatants.filter(
    (c) => c.deathSaves !== null || c.pc !== null || c.isMine,
  );

  if (aftermath) {
    if (!manage && hidden === aftermath) return null;
    const fallenNames = new Set(
      combat.combatants.filter((c) => (c.deathSaves?.failures ?? 0) >= 3).map((c) => c.name),
    );
    const head = AFTERMATH_TEXT[aftermath];
    return (
      <div
        className={`fight-end${aftermath === 'tpk' ? ' fight-end-tpk' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={head.title}
      >
        <div className="fight-end-inner">
          <p className="fight-end-icon" aria-hidden="true">
            <Icon name={head.icon} />
          </p>
          <h2>{head.title}</h2>
          <p>{head.sub}</p>
          {aftermath === 'victory' && manage && combat.victoryXp ? (
            <p className="small">
              Worth <strong>{combat.victoryXp} XP</strong> (SRD)
              {heroes.length > 1
                ? `: ${Math.floor(combat.victoryXp / heroes.length)} each for ${heroes.length} heroes`
                : ''}
              . You level by milestones, so this is for your notes.
            </p>
          ) : null}
          {aftermath === 'tpk' &&
            (deaths ?? [])
              .filter((d) => fallenNames.has(d.name) && !d.revivedAt)
              .map((d) => <ObituaryCard key={d.id} d={d} />)}
          {error && (
            <p role="alert" className="alert small">
              {error}
            </p>
          )}
          {manage ? (
            <button type="button" className="primary" onClick={() => void act({ action: 'end' })}>
              Close the fight
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => setHidden(aftermath)}>
              OK
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!combat.outcomeOpen) return null;
  if (!manage) {
    const fallen = combat.outcome === 'fallen';
    const outcomeKey = combat.outcome ?? 'open';
    // A pop-up in the middle of the screen (owner request 2026-12-02); OK puts it away into
    // the small pill at the top, which stays until the DM decides.
    if (waitTucked !== outcomeKey) {
      return (
        <div className="fight-wait-pop-wrap">
          <div
            className={`fight-wait-pop${fallen ? ' fallen' : ''}`}
            role="alertdialog"
            aria-label={fallen ? 'All the heroes have fallen' : 'The enemies are down'}
          >
            <p className="fight-wait-pop-icon" aria-hidden="true">
              <Icon name={fallen ? 'skull' : 'trophy'} />
            </p>
            <h2>{fallen ? 'All the heroes have fallen…' : 'The enemies are down!'}</h2>
            <p className="muted">
              {fallen ? 'The DM decides what happens next.' : 'Waiting for the DM…'}
            </p>
            <button type="button" className="primary" onClick={() => setWaitTucked(outcomeKey)}>
              OK
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="fight-wait" role="status">
        {fallen ? (
          <>
            <Icon name="skull" /> All the heroes have fallen… the DM decides what happens next.
          </>
        ) : (
          <>
            <Icon name="trophy" /> The enemies are down! Waiting for the DM…
          </>
        )}
      </div>
    );
  }
  return (
    <div className="notice-backdrop fate-light">
      <div
        className="fight-decide"
        role="alertdialog"
        aria-modal="true"
        aria-label="The fight is decided"
      >
        {combat.outcome === 'fallen' ? (
          <>
            <h2>
              <Icon name="skull" /> All the heroes have fallen
            </h2>
            <p className="small muted">
              Turns are paused. What happens now is up to you: the rules leave it to the DM.
            </p>
            {divine ? (
              <div className="fight-divine">
                <p className="small">
                  <Icon name="sparkles" /> The gods are watching. Who rises with 1 HP?
                </p>
                <div className="fight-choices">
                  {combat.combatants
                    .filter((c) => c.deathSaves !== null && c.hp?.current === 0)
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="fight-choice"
                        disabled={busy}
                        onClick={() =>
                          void act({
                            action: 'revive',
                            combatantId: c.id,
                            how: 'divine intervention',
                          }).then((ok) => ok && setDivine(false))
                        }
                      >
                        <span className="chip-icon" aria-hidden="true">
                          <Icon name={(c.deathSaves?.failures ?? 0) >= 3 ? 'flame' : 'sparkles'} />
                        </span>
                        <span className="chip-text">
                          <strong>{c.name}</strong>
                          <small>
                            {(c.deathSaves?.failures ?? 0) >= 3
                              ? 'Dead: brought back from beyond'
                              : 'Dying: wakes up with 1 HP'}
                          </small>
                        </span>
                      </button>
                    ))}
                </div>
                <button
                  type="button"
                  className="link-button small"
                  disabled={busy}
                  onClick={() => setDivine(false)}
                >
                  <Icon name="arrow-left" /> Back to the choices
                </button>
              </div>
            ) : (
              <div className="fight-choices">
                {FALLEN_CHOICES.map(([choice, icon, label, detail]) => (
                  <button
                    key={choice}
                    type="button"
                    className="fight-choice"
                    disabled={busy}
                    onClick={() => void choose(choice)}
                  >
                    <span className="chip-icon" aria-hidden="true">
                      <Icon name={icon} />
                    </span>
                    <span className="chip-text">
                      <strong>{label}</strong>
                      <small>{detail}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <h2>
              <Icon name="trophy" /> Victory!
            </h2>
            <p className="small muted">
              Every enemy is down
              {combat.victoryXp ? ` (worth ${combat.victoryXp} XP by the SRD)` : ''}.
            </p>
            <div className="row">
              <button
                type="button"
                className="primary"
                onClick={() => void act({ action: 'outcome', choice: 'victory' })}
              >
                <Icon name="trophy" /> End the fight
              </button>
              <button type="button" onClick={() => void act({ action: 'outcome', choice: 'keep' })}>
                <Icon name="swords" /> Keep going (more are coming)
              </button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="alert small">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
