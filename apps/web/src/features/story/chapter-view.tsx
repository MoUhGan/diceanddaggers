'use client';

import { Icon } from '../ui/icon';
import { crValue, parseMonsterList } from '@vtt/game-engine';
import type { StoryChapter, StoryDoc, StoryLoot } from '@vtt/shared';
import { useState, type ReactNode } from 'react';
import { GiveLootButton } from '../characters/give-loot';
import { chapterSteps, stepKind, type StepBattle } from './chapter-steps';
import { SceneKindChip, SceneKindLine } from './scene-kind';
import { DmHelp } from './dm-help';
import { DmNote } from './dm-note';
import { MilestoneButton } from './milestone';
import { creatureName } from './run-encounter';
import { EncounterMonsters } from './stat-block';
import { StoryWords } from './story-words';

/**
 * A chapter of the campaign story, read-only, in reading order (owner request 2026-12-20): the
 * story, then each scene with everything it needs, how it ends, and lists to look things up in.
 * Used by the story previews, the story editor and the DM's Story tab at the table.
 */
export function ChapterView({
  chapter: c,
  recurringNpcs = [],
  campaignId,
  encounterAction,
  partyLevel,
  done,
  onToggleBeat,
  sendAction,
}: {
  /** Table view: a control per encounter (e.g. "Run this encounter"), given its monster text. */
  encounterAction?: (
    monsters: string,
    partyLevel: number | undefined,
    sceneId: string | undefined,
    encounterId: string | undefined,
  ) => ReactNode;
  /** Table view: ids of the scenes and battles already played (ticked). */
  done?: string[];
  /** Table view: tick a scene or battle done; shows the tick boxes. */
  onToggleBeat?: (beatId: string, done: boolean) => void;
  /** Table view: a "Send to players" control beside text meant to be read out. */
  sendAction?: (title: string, text: string) => ReactNode;
  /** The party's level in this chapter: invented creatures get stand-ins that fit it. */
  partyLevel?: number | undefined;
  /** Set for the DM: shows the milestone button. */
  campaignId?: string;
  chapter: StoryChapter;
  /** Campaign-wide NPCs to list with this chapter's (the table view wants them). */
  recurringNpcs?: StoryDoc['npcs'];
}) {
  const doneSet = new Set(done ?? []);
  const tickBox = (id: string | undefined, label: string) =>
    onToggleBeat && id ? (
      <input
        type="checkbox"
        className="beat-tick"
        checked={doneSet.has(id)}
        aria-label={`${label}: done`}
        title="Tick when this has happened at the table"
        onChange={(e) => onToggleBeat(id, e.target.checked)}
      />
    ) : null;
  // Someone listed both in the chapter and campaign-wide is one person.
  const npcs = [...c.npcs, ...recurringNpcs.filter((r) => !c.npcs.some((n) => n.name === r.name))];
  const people = [...npcs.map((n) => n.name), c.meeting.npc];
  const magic = c.items.filter((it) => it.magic);
  const plain = c.items.filter((it) => !it.magic);
  // People and magic items are marked wherever the story mentions them.
  const hl = (text: string) => (
    <StoryWords text={text} people={people} magic={magic.map((m) => m.name)} />
  );
  const isBattle = (monsters: string) =>
    parseMonsterList(monsters, partyLevel).some((m) => m.monster);
  const encounters = c.locations.flatMap((l) => l.encounters.map((e) => ({ ...e, where: l.name })));
  // A battle has creatures; an old "encounter" without any (a crowd, a skill challenge) is
  // listed at the end instead.
  const battles = encounters.filter((e) => isBattle(e.monsters));
  const calm = encounters.filter((e) => !isBattle(e.monsters));
  const empty =
    !c.goal &&
    !c.hook &&
    !c.summary &&
    !c.meeting.npc &&
    c.scenes.length + c.locations.length + npcs.length + c.items.length + c.secrets.length === 0;
  if (empty) return <p className="muted small">Nothing written for this chapter yet.</p>;
  const steps = chapterSteps({ ...c, npcs }, isBattle);

  const meeting = (
    <section className="story-card story-meeting" aria-label="The meeting">
      <p className="story-card-tag">
        <Icon name="speech" /> The meeting
      </p>
      <p className="story-encounter-head">
        <strong>{c.meeting.npc}</strong>
        {c.meeting.where && (
          <span className="muted">
            <Icon name="pin" /> {c.meeting.where}
          </span>
        )}
      </p>
      {c.meeting.setup && <ReadAloud>{hl(c.meeting.setup)}</ReadAloud>}
      {c.meeting.setup && sendAction?.(c.meeting.where || c.meeting.npc, c.meeting.setup)}
      <dl className="meeting-facts">
        {c.meeting.wants && (
          <>
            <dt>Wants</dt>
            <dd>{hl(c.meeting.wants)}</dd>
          </>
        )}
        {c.meeting.knows && (
          <>
            <dt>Knows</dt>
            <dd>{hl(c.meeting.knows)}</dd>
          </>
        )}
        {c.meeting.gives && (
          <>
            <dt>Can give</dt>
            <dd>{hl(c.meeting.gives)}</dd>
          </>
        )}
        {c.meeting.howToGet && (
          <>
            <dt>How to get it</dt>
            <dd>{hl(c.meeting.howToGet)}</dd>
          </>
        )}
      </dl>
    </section>
  );
  const battle = (e: StepBattle, n: number) => (
    <section
      key={e.id ?? `${e.where}-${n}`}
      className={`story-card story-battle${e.id && doneSet.has(e.id) ? ' is-done' : ''}`}
      aria-label="The battle"
    >
      <p className="story-card-tag">
        <Icon name="sword" /> The battle
      </p>
      <p className="story-encounter-head">
        {tickBox(e.id, e.name || 'Battle')}
        <strong>{e.name || 'Battle'}</strong>
        {e.difficulty && <span className="chip">{e.difficulty}</span>}
      </p>
      {e.monsters && <EncounterMonsters text={e.monsters} partyLevel={partyLevel} />}
      {e.monsters && encounterAction?.(e.monsters, partyLevel, e.sceneId, e.id)}
      {e.notes && <DmNote label="Tactics">{hl(e.notes)}</DmNote>}
      <DmHelp help={e.help} mark={hl} />
      {e.loot.length > 0 && <LootList loot={e.loot} campaignId={campaignId} magic={magic} />}
    </section>
  );

  // Lists to look things up in, after the story: one box at a time.
  const parts: { id: string; icon: string; label: string; count: number; body: ReactNode }[] = [
    {
      id: 'npcs',
      icon: 'drama',
      label: 'NPCs',
      count: npcs.length,
      body: (
        <>
          <ul className="plain story-list">
            {npcs.map((n) => (
              <li key={n.id ?? n.name}>
                <strong>{n.name}</strong>
                {n.role ? ` — ${n.role}` : ''}
                {n.description && <p>{n.description}</p>}
                {n.motive && <p className="muted">Wants: {n.motive}</p>}
                {n.secret && <DmNote label="Secret">{hl(n.secret)}</DmNote>}
              </li>
            ))}
          </ul>
        </>
      ),
    },
    {
      id: 'magic',
      icon: 'sparkles',
      label: 'Magic items',
      count: magic.length,
      body: (
        <section className="story-magic" aria-label="Magic items to find (DM only)">
          <ul className="plain story-magic-list">
            {magic.map((it) => (
              <li key={it.id ?? it.name} className="story-magic-item">
                <div className="story-magic-head">
                  <strong>{it.name}</strong>
                  {it.rarity && <span className="chip chip-magic">{it.rarity}</span>}
                  {it.attunement && <span className="chip">needs attunement</span>}
                  {campaignId && (
                    <GiveLootButton
                      campaignId={campaignId}
                      className="small story-magic-give"
                      label="Give"
                      title={`Give ${it.name} to a character`}
                      preset={{
                        name: it.name,
                        kind: /^(potion|elixir|oil)\b/i.test(it.name) ? 'potion' : 'magic',
                        notes: [
                          [it.rarity, it.attunement ? 'requires attunement' : '']
                            .filter(Boolean)
                            .join(', '),
                          it.effect,
                        ]
                          .filter(Boolean)
                          .join('. '),
                      }}
                    />
                  )}
                </div>
                {it.description && <p>{it.description}</p>}
                {it.effect && (
                  <p>
                    <strong className="story-label">Effect:</strong> {it.effect}
                  </p>
                )}
                {it.foundHow && (
                  <p className="story-magic-found">
                    <strong className="story-label">Found:</strong> {it.foundHow}
                  </p>
                )}
                {it.purpose && <p className="muted">Why it matters: {it.purpose}</p>}
              </li>
            ))}
          </ul>
        </section>
      ),
    },
    {
      id: 'secrets',
      icon: 'search',
      label: 'Secrets & clues',
      count: c.secrets.length,
      body: (
        <>
          <ul className="plain story-list">
            {c.secrets.map((x) => (
              <li key={x.id ?? x.text}>
                <DmNote label="Secret">
                  <p>{hl(x.text)}</p>
                  {x.howToFind && <p className="muted">Found by: {hl(x.howToFind)}</p>}
                </DmNote>
              </li>
            ))}
          </ul>
        </>
      ),
    },
    {
      id: 'items',
      icon: 'backpack',
      label: 'Items',
      count: plain.length,
      body: (
        <>
          <ul className="plain story-list">
            {plain.map((it) => (
              <li key={it.id ?? it.name}>
                <strong>{it.name}</strong>
                {it.required && <span className="chip chip-accent">needed</span>}
                {it.description && <p>{it.description}</p>}
                {it.purpose && <DmNote label="Purpose">{it.purpose}</DmNote>}
              </li>
            ))}
          </ul>
        </>
      ),
    },
    {
      id: 'enemies',
      icon: 'skull',
      label: 'Enemies',
      count: battles.length > 1 ? battles.length : 0,
      body: <EnemyRoster texts={battles.map((e) => e.monsters)} partyLevel={partyLevel} />,
    },
    {
      id: 'encounters',
      icon: 'swords',
      label: 'Other encounters',
      count: calm.length,
      body: (
        <>
          <ul className="plain story-list">
            {calm.map((e, n) => (
              <li key={e.id ?? `calm-${n}`}>
                <strong>{e.name || 'Encounter'}</strong>
                <span className="muted">
                  {' '}
                  · <Icon name="pin" /> {e.where}
                </span>
                {e.monsters && <p className="muted">{e.monsters}</p>}
                {e.notes && <DmNote label="Notes">{hl(e.notes)}</DmNote>}
              </li>
            ))}
          </ul>
        </>
      ),
    },
  ].filter((p) => p.count > 0);

  return (
    <div className="chapter-view stack">
      <section className="story-lead" aria-label="The story">
        {c.summary && <p className="story-text">{hl(c.summary)}</p>}
        {c.goal && (
          <p>
            <strong className="story-label">The heroes&rsquo; goal:</strong> {hl(c.goal)}
          </p>
        )}
        {c.hook && (
          <p>
            <strong className="story-label">How it starts:</strong> {hl(c.hook)}{' '}
            {sendAction?.('', c.hook)}
          </p>
        )}
      </section>

      {steps.length > 0 && (
        <section aria-label="Scene by scene">
          <h3 className="story-part-title">Scene by scene</h3>
          <ol className="plain story-steps">
            {steps.map((st, n) => {
              const { scene, place } = st;
              const title = scene?.title ?? place?.name ?? '';
              return (
                <li
                  key={scene?.id ?? place?.id ?? `${title}-${n}`}
                  className={`story-step${scene?.id && doneSet.has(scene.id) ? ' is-done' : ''}`}
                >
                  <div className="story-step-head">
                    <span className="story-step-n" aria-hidden="true">
                      {n + 1}
                    </span>
                    {tickBox(scene?.id, title)}
                    {/* The number is shown beside it; the AI often writes one too. */}
                    <h4>{title.replace(/^(scene\s*)?\d+\s*[.:)-]\s*/i, '')}</h4>
                    <SceneKindChip kind={stepKind(st)} />
                    {place && (
                      <span className="muted small">
                        {scene && (
                          <>
                            <Icon name="pin" /> {place.name}
                          </>
                        )}
                        {campaignId && place.sceneId && (
                          <a
                            className="story-map-link"
                            href={`/campaigns/${encodeURIComponent(campaignId)}/scenes/${encodeURIComponent(place.sceneId)}`}
                          >
                            <Icon name="map" /> Open map
                          </a>
                        )}
                      </span>
                    )}
                  </div>
                  <SceneKindLine kind={stepKind(st)} />
                  {scene?.description && <p className="story-text">{hl(scene.description)}</p>}
                  {place && !st.samePlace && (
                    <>
                      {place.readAloud && <ReadAloud>{hl(place.readAloud)}</ReadAloud>}
                      {place.readAloud && sendAction?.(place.name, place.readAloud)}
                      {place.description && (
                        <p>
                          <strong className="story-label">The place:</strong>{' '}
                          {hl(place.description)}
                        </p>
                      )}
                      {place.dmNotes && <DmNote>{hl(place.dmNotes)}</DmNote>}
                    </>
                  )}
                  {st.people.length > 0 && (
                    <p>
                      <strong className="story-label">Who&rsquo;s here:</strong>{' '}
                      {st.people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join(', ')}
                    </p>
                  )}
                  {scene && <DmHelp help={scene.help} mark={hl} />}
                  {st.meeting && meeting}
                  {st.battles.map(battle)}
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {steps.length === 0 && c.meeting.npc && meeting}

      {(c.outcomes.success || c.outcomes.failure || c.milestoneLevel) && (
        <section aria-label="How it ends">
          <h3 className="story-part-title">How it ends</h3>
          {c.outcomes.success && (
            <p>
              <strong className="story-label">If they succeed:</strong> {hl(c.outcomes.success)}{' '}
              {sendAction?.('Victory', c.outcomes.success)}
            </p>
          )}
          {c.outcomes.failure && (
            <p>
              <strong className="story-label">If they fail:</strong> {hl(c.outcomes.failure)}
            </p>
          )}
          {c.milestoneLevel && (
            <p className="milestone-line">
              <strong className="story-label">Milestone:</strong> the party reaches level{' '}
              {c.milestoneLevel} when this chapter ends.{' '}
              {campaignId && <MilestoneButton campaignId={campaignId} level={c.milestoneLevel} />}
            </p>
          )}
        </section>
      )}

      {parts.length > 0 && (
        <section aria-label="Look things up">
          <h3 className="story-part-title">Look things up</h3>
          <StoryParts parts={parts} />
        </section>
      )}
    </div>
  );
}

/** Words to read to the players, marked so the DM never has to guess which they are. */
function ReadAloud({ children }: { children: ReactNode }) {
  return (
    <blockquote className="read-aloud">
      <span className="read-aloud-tag">
        <Icon name="speech" /> Read aloud
      </span>
      {children}
    </blockquote>
  );
}

/** The chapter's parts as tabs, one box at a time. */
function StoryParts({
  parts,
}: {
  parts: { id: string; icon: string; label: string; count: number; body: ReactNode }[];
}) {
  const [picked, setPicked] = useState(parts[0]?.id ?? '');
  const shown = parts.find((p) => p.id === picked) ?? parts[0];
  if (!shown) return null;
  return (
    <div className="story-parts">
      <div className="story-parts-tabs" role="tablist" aria-label="Chapter details">
        {parts.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={p.id === shown.id}
            className="story-parts-tab"
            onClick={() => setPicked(p.id)}
          >
            <span aria-hidden="true">
              <Icon name={p.icon} />
            </span>{' '}
            {p.label}
            <span className="story-parts-n">{p.count}</span>
          </button>
        ))}
      </div>
      <section className="story-part" role="tabpanel" aria-label={shown.label}>
        {shown.body}
      </section>
    </div>
  );
}

/**
 * The creatures the DM needs for the chapter, one row each (owner request 2026-11-22): how
 * many fight at once, how many in all, their key numbers and which encounters use them.
 */
function EnemyRoster({ texts, partyLevel }: { texts: string[]; partyLevel?: number | undefined }) {
  type Row = {
    name: string;
    most: number;
    total: number;
    m: NonNullable<ReturnType<typeof parseMonsterList>[number]['monster']>;
    standIn: boolean;
    in: number[];
  };
  const rows = new Map<string, Row>();
  texts.forEach((t, i) => {
    for (const e of parseMonsterList(t, partyLevel)) {
      // Hazards, skill challenges and prose are not creatures to prepare.
      if (!e.monster) continue;
      const name = e.standIn ? creatureName(e.label) : e.monster.name;
      const key = name.toLowerCase();
      const row = rows.get(key) ?? {
        name,
        most: 0,
        total: 0,
        m: e.monster,
        standIn: e.standIn,
        in: [],
      };
      row.most = Math.max(row.most, e.count);
      row.total += e.count;
      if (!row.in.includes(i + 1)) row.in.push(i + 1);
      rows.set(key, row);
    }
  });
  if (rows.size === 0) return null;
  const list = [...rows.values()].sort((a, b) => crValue(b.m.cr) - crValue(a.m.cr));
  return (
    <div className="enemy-roster">
      <p className="enemy-roster-title">
        <strong>Enemies you&rsquo;ll need</strong>
      </p>
      <table className="enemy-table">
        <thead>
          <tr>
            <th scope="col">Creature</th>
            <th scope="col" title="The most in one fight">
              At once
            </th>
            <th scope="col" title="In the whole chapter">
              Total
            </th>
            <th scope="col">CR</th>
            <th scope="col">AC</th>
            <th scope="col">HP</th>
            <th scope="col">Encounters</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.name}>
              <th scope="row">
                {r.name}
                {r.standIn && <small className="muted"> as {r.m.name}</small>}
              </th>
              <td>{r.most}</td>
              <td>{r.total}</td>
              <td>{r.m.cr}</td>
              <td>{r.m.ac}</td>
              <td>{r.m.hp}</td>
              <td className="muted">{r.in.map((n) => `#${n}`).join(' ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export { chapterPartyLevel } from '@vtt/shared';

const COINS = /\b(cp|sp|ep|gp|pp|gold|silver|copper|platinum|coins?)\b/i;

/** What an encounter drops; the DM can hand any item straight to a character. */
function LootList({
  loot,
  campaignId,
  magic,
}: {
  loot: StoryLoot[];
  campaignId?: string | undefined;
  magic: StoryChapter['items'];
}) {
  return (
    <div className="story-loot">
      <p className="story-loot-title">
        <strong>
          <Icon name="coins" /> Loot if defeated
        </strong>
      </p>
      <ul className="plain">
        {loot.map((x, i) => {
          const item = x.magic
            ? magic.find((m) => m.name.toLowerCase() === x.name.toLowerCase())
            : undefined;
          return (
            <li key={`${x.name}-${i}`} className={x.magic ? 'story-loot-magic' : undefined}>
              {x.magic ? (
                <span aria-hidden="true">
                  <Icon name="sparkles" />{' '}
                </span>
              ) : null}
              <strong>{x.name}</strong>
              {x.amount ? <span> ({x.amount})</span> : null}
              {x.droppedBy ? <span className="muted"> — from {x.droppedBy}</span> : null}
              {x.magic && <span className="chip chip-magic">magic item</span>}
              {campaignId && !COINS.test(`${x.name} ${x.amount}`) && (
                <GiveLootButton
                  campaignId={campaignId}
                  className="small story-loot-give"
                  label="Give"
                  title={`Give ${x.name} to a character`}
                  preset={{
                    name: x.name,
                    kind: x.magic
                      ? /^(potion|elixir|oil)\b/i.test(x.name)
                        ? 'potion'
                        : 'magic'
                      : /^(potion|elixir)\b/i.test(x.name)
                        ? 'potion'
                        : 'gear',
                    notes: item
                      ? [item.rarity, item.attunement ? 'requires attunement' : '', item.effect]
                          .filter(Boolean)
                          .join('. ')
                      : x.notes,
                  }}
                />
              )}
              {x.notes && <p className="muted">{x.notes}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
