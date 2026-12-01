'use client';

import { Icon } from '../ui/icon';
import { parseMonsterList, type EncounterMonster } from '@vtt/game-engine';
import { StoryResponse, type StoryChapter, type StoryDoc } from '@vtt/shared';
import { useEffect, useMemo, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { MAP_DROP_TYPE } from '../map/map-board';
import { chapterPartyLevel } from './chapter-view';
import { creatureName } from './run-encounter';

/** What a dragged (or clicked) enemy carries to the map. */
export type EnemyDrop = {
  kind: 'enemy';
  name: string;
  /** The SRD creature whose stats it uses (itself, or a stand-in). */
  statBlock: string | null;
  hp: number | null;
  dex: number;
  /** Squares across. */
  size: number;
  hidden: boolean;
};

function sizeOf(size: string | undefined): number {
  const s = (size ?? '').toLowerCase();
  if (s.startsWith('large')) return 2;
  if (s.startsWith('huge')) return 3;
  if (s.startsWith('gargantuan')) return 4;
  return 1;
}

export function enemyDrop(m: EncounterMonster, hidden: boolean): EnemyDrop {
  return {
    kind: 'enemy',
    name: (m.standIn || !m.monster ? creatureName(m.label) : m.monster.name).slice(0, 100),
    statBlock: m.monster?.name ?? null,
    hp: m.monster?.hp ?? null,
    dex: m.monster?.abilities.dex ?? 10,
    size: sizeOf(m.monster?.size),
    hidden,
  };
}

/** How many tokens on the scene already carry this creature's name ("Goblin", "Goblin 2"…). */
export function placedCount(labels: readonly string[], name: string): number {
  const base = name.toLowerCase();
  return labels.filter((l) => {
    const x = l.toLowerCase();
    return x === base || (x.startsWith(`${base} `) && /^\d+$/.test(x.slice(base.length + 1)));
  }).length;
}

/**
 * DM at the table (owner request 2026-11-22): the current story chapter's enemies, ready to
 * drag onto the map. Dropping one places its token and puts it in the fight with its stats
 * (a stand-in's for invented creatures); ＋ places it in the middle of the map instead.
 */
export function EnemyTray({
  campaignId,
  labels,
  onPlace,
  defaultOpen = true,
}: {
  /** Folded while a fight is running. */
  defaultOpen?: boolean;
  campaignId: string;
  /** Token labels on the scene in play. */
  labels: readonly string[];
  /** Click instead of drag: place in the middle of the map. */
  onPlace: (d: EnemyDrop) => void;
}) {
  const [story, setStory] = useState<StoryDoc | null | undefined>(undefined);
  const [hidden, setHidden] = useState(true);
  const [other, setOther] = useState('');
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/story`)
      .then(({ json }) => live && setStory(StoryResponse.parse(json).data.story))
      .catch(() => live && setStory(null));
    return () => {
      live = false;
    };
  }, [campaignId]);

  const chapter: StoryChapter | null = useMemo(
    () =>
      story
        ? (story.chapters.find((c) => c.id === story.currentChapterId) ?? story.chapters[0] ?? null)
        : null,
    [story],
  );
  const level = story && chapter ? chapterPartyLevel(story, chapter.id) : undefined;
  const encounters = useMemo(
    () =>
      (chapter?.locations ?? []).flatMap((l) =>
        l.encounters
          .map((e) => ({
            name: e.name || 'Encounter',
            difficulty: e.difficulty,
            where: l.name,
            creatures: merge(parseMonsterList(e.monsters, level).filter((m) => m.monster)),
          }))
          .filter((e) => e.creatures.length > 0),
      ),
    [chapter, level],
  );
  const otherEntry = other.trim() ? (parseMonsterList(other, level)[0] ?? null) : null;

  const row = (m: EncounterMonster, key: string, count: number) => {
    const d = enemyDrop(m, hidden);
    const placed = placedCount(labels, d.name);
    const done = count > 0 && placed >= count;
    return (
      <li
        key={key}
        className={`enemy-tray-row${done ? ' done' : ''}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(MAP_DROP_TYPE, JSON.stringify(d));
          e.dataTransfer.effectAllowed = 'copy';
        }}
        title={`Drag ${d.name} onto the map`}
      >
        <span className="drag-grip" aria-hidden="true">
          <Icon name="grip" />
        </span>
        <span className="enemy-tray-name">
          <strong>{d.name}</strong>
          <small className="muted">
            {m.monster ? `AC ${m.monster.ac} · HP ${m.monster.hp} · CR ${m.monster.cr}` : ''}
            {m.standIn && m.monster ? ` · as ${m.monster.name}` : ''}
          </small>
        </span>
        {count > 0 && (
          <span className={`chip${done ? ' chip-ok' : ''}`} title="On the map / needed">
            {placed}/{count}
          </span>
        )}
        <button
          type="button"
          className="small"
          aria-label={`Place ${d.name} in the middle of the map`}
          onClick={() => onPlace(d)}
        >
          <Icon name="plus" />
        </button>
      </li>
    );
  };

  return (
    <details className="enemy-tray" open={defaultOpen}>
      <summary className="enemy-tray-head">
        <span>
          <Icon name="skull" /> <strong>Enemies</strong>
          {chapter ? <span className="muted"> · {chapter.title}</span> : null}
        </span>
      </summary>
      <div className="enemy-tray-tools">
        <span
          className="small muted"
          title="The token goes where you drop it and joins the fight with its stats and a rolled initiative. A fight starts if none is running."
        >
          Drag onto the map, or <Icon name="plus" />
        </span>
        <label className="small">
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />{' '}
          hidden
        </label>
      </div>
      {story === undefined ? (
        <p className="small muted">Loading the story…</p>
      ) : encounters.length === 0 ? (
        <p className="small muted">
          {chapter
            ? `No enemies listed in “${chapter.title}”.`
            : 'No story yet: type a creature below.'}
        </p>
      ) : (
        <div className="stack">
          {encounters.map((e, i) => (
            <details key={`${e.where}-${i}`} className="enemy-tray-encounter" open={i === 0}>
              <summary>
                <strong>
                  {encounters.length > 1 ? `Battle ${i + 1}` : 'The battle'}: {e.name}
                </strong>
                {e.difficulty ? <span className="muted"> ({e.difficulty})</span> : null}
                <span className="enemy-tray-where muted">
                  <Icon name="pin" /> {e.where}
                </span>
              </summary>
              <ul className="plain enemy-tray-list">
                {e.creatures.map((m, j) => row(m, `${i}-${j}`, m.count))}
              </ul>
            </details>
          ))}
        </div>
      )}
      <label className="field small enemy-tray-other">
        <span className="visually-hidden">Any other creature</span>
        <input
          value={other}
          maxLength={80}
          placeholder="Other creature: Goblin, Owlbear…"
          onChange={(e) => setOther(e.target.value)}
        />
      </label>
      {otherEntry?.monster && (
        <ul className="plain enemy-tray-list">{row(otherEntry, 'other', 0)}</ul>
      )}
      {otherEntry && !otherEntry.monster && (
        <p className="small muted">Not a creature the app knows; it will be added without stats.</p>
      )}
    </details>
  );
}

/** The same creature named twice in one encounter is one row with both counts. */
function merge(list: EncounterMonster[]): EncounterMonster[] {
  const out: EncounterMonster[] = [];
  for (const m of list) {
    const name = enemyDrop(m, false).name;
    const same = out.find((x) => enemyDrop(x, false).name === name);
    if (same) same.count += m.count;
    else out.push({ ...m });
  }
  return out;
}
