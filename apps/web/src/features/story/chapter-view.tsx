import { crValue, parseMonsterList } from '@vtt/game-engine';
import type { StoryChapter, StoryDoc, StoryLoot } from '@vtt/shared';
import type { ReactNode } from 'react';
import { GiveLootButton } from '../characters/give-loot';
import { DmNote } from './dm-note';
import { MilestoneButton } from './milestone';
import { creatureName } from './run-encounter';
import { EncounterMonsters } from './stat-block';

/**
 * A chapter of the campaign story, read-only, with each part in its own fold-out section.
 * Used by the story previews, the story editor and the DM's Story tab at the table.
 */
export function ChapterView({
  chapter: c,
  recurringNpcs = [],
  openParts = false,
  campaignId,
  encounterAction,
  partyLevel,
}: {
  /** Table view: a control per encounter (e.g. "Run this encounter"), given its monster text. */
  encounterAction?: (monsters: string, partyLevel: number | undefined) => ReactNode;
  /** The party's level in this chapter: invented creatures get stand-ins that fit it. */
  partyLevel?: number | undefined;
  /** Set for the DM: shows the milestone button. */
  campaignId?: string;
  chapter: StoryChapter;
  /** Campaign-wide NPCs to list with this chapter's (the table view wants them). */
  recurringNpcs?: StoryDoc['npcs'];
  /** Open every part (handy when there is room). */
  openParts?: boolean;
}) {
  const npcs = [...c.npcs, ...recurringNpcs];
  const magic = c.items.filter((it) => it.magic);
  const plain = c.items.filter((it) => !it.magic);
  // Magic item names are highlighted wherever the DM text mentions them.
  const hl = (text: string) => <Highlight text={text} names={magic.map((m) => m.name)} />;
  // Every encounter of the chapter in one list, with the place it happens (owner request
  // 2026-11-22): the DM sees what to prepare and what each fight drops.
  const encounters = c.locations.flatMap((l) => l.encounters.map((e) => ({ ...e, where: l.name })));
  const empty =
    !c.goal &&
    !c.hook &&
    !c.summary &&
    c.scenes.length + c.locations.length + npcs.length + c.items.length + c.secrets.length === 0;
  if (empty) return <p className="muted small">Nothing written for this chapter yet.</p>;

  return (
    <div className="chapter-view stack small">
      {c.milestoneLevel && (
        <p className="milestone-line">
          <strong>Milestone:</strong> the party reaches level {c.milestoneLevel} when this chapter
          ends. {campaignId && <MilestoneButton campaignId={campaignId} level={c.milestoneLevel} />}
        </p>
      )}
      {c.goal && (
        <p>
          <strong>Goal:</strong> {c.goal}
        </p>
      )}
      {c.hook && (
        <p>
          <strong>Hook:</strong> {c.hook}
        </p>
      )}
      {c.summary && <p className="story-text">{hl(c.summary)}</p>}

      {magic.length > 0 && (
        <section className="story-magic" aria-label="Magic items to find (DM only)">
          <p className="story-magic-tag">
            <span aria-hidden="true">✨</span> Magic items to find · DM only
          </p>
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
                      label="🎁 Give"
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
                    <strong>Effect:</strong> {it.effect}
                  </p>
                )}
                {it.foundHow && (
                  <p className="story-magic-found">
                    <strong>Found:</strong> {it.foundHow}
                  </p>
                )}
                {it.purpose && <p className="muted">Why it matters: {it.purpose}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {encounters.length > 0 && (
        <details className="fold story-encounters" open>
          <summary>⚔️ Encounters ({encounters.length})</summary>
          <EnemyRoster texts={encounters.map((e) => e.monsters)} partyLevel={partyLevel} />
          <ol className="plain story-list">
            {encounters.map((e, n) => (
              <li key={e.id ?? `${e.where}-${n}`} className="story-encounter">
                <p className="story-encounter-head">
                  <strong>
                    {n + 1}. {e.name || 'Encounter'}
                  </strong>
                  {e.difficulty && <span className="chip">{e.difficulty}</span>}
                  <span className="muted">📍 {e.where}</span>
                </p>
                {e.monsters && <EncounterMonsters text={e.monsters} partyLevel={partyLevel} />}
                {e.monsters && encounterAction?.(e.monsters, partyLevel)}
                {e.notes && <DmNote label="Tactics">{hl(e.notes)}</DmNote>}
                {e.loot.length > 0 && (
                  <LootList loot={e.loot} campaignId={campaignId} magic={magic} />
                )}
              </li>
            ))}
          </ol>
        </details>
      )}

      {c.scenes.length > 0 && (
        <details className="fold" open>
          <summary>Scenes ({c.scenes.length})</summary>
          <ol className="story-list story-scenes">
            {c.scenes.map((sc) => (
              <li key={sc.id ?? sc.title}>
                <strong>{sc.title}</strong>
                {sc.description && <p className="story-text">{hl(sc.description)}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}

      {c.locations.length > 0 && (
        <details className="fold" open={openParts}>
          <summary>Locations ({c.locations.length})</summary>
          <ul className="plain story-list">
            {c.locations.map((l) => (
              <li key={l.id ?? l.name}>
                <strong>{l.name}</strong>
                {l.description && <p>{l.description}</p>}
                {l.readAloud && <blockquote className="read-aloud">{l.readAloud}</blockquote>}
                {l.dmNotes && <DmNote>{hl(l.dmNotes)}</DmNote>}
                {l.encounters.length > 0 && (
                  <p className="muted">
                    ⚔️ {l.encounters.map((e) => e.name || 'Encounter').join(', ')} (see Encounters)
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {npcs.length > 0 && (
        <details className="fold" open={openParts}>
          <summary>NPCs ({npcs.length})</summary>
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
        </details>
      )}

      {plain.length > 0 && (
        <details className="fold" open={openParts}>
          <summary>Items ({plain.length})</summary>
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
        </details>
      )}

      {c.secrets.length > 0 && (
        <details className="fold" open={openParts}>
          <summary>Secrets &amp; clues ({c.secrets.length})</summary>
          <ul className="plain story-list">
            {c.secrets.map((s) => (
              <li key={s.id ?? s.text}>
                <DmNote label="Secret">
                  <p>{hl(s.text)}</p>
                  {s.howToFind && <p className="muted">Found by: {hl(s.howToFind)}</p>}
                </DmNote>
              </li>
            ))}
          </ul>
        </details>
      )}

      {(c.outcomes.success || c.outcomes.failure) && (
        <details className="fold" open={openParts}>
          <summary>Outcomes</summary>
          {c.outcomes.success && (
            <p>
              <strong>Success:</strong> {c.outcomes.success}
            </p>
          )}
          {c.outcomes.failure && (
            <p>
              <strong>Failure:</strong> {c.outcomes.failure}
            </p>
          )}
        </details>
      )}
    </div>
  );
}

/** The text with each of these names marked (case-insensitive), for the DM's eye. */
function Highlight({ text, names }: { text: string; names: string[] }) {
  const wanted = names.map((n) => n.trim()).filter((n) => n.length >= 3);
  if (!wanted.length) return <>{text}</>;
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${wanted.map(esc).join('|')})`, 'gi');
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="story-magic-mark" title="Magic item">
            ✨{p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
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

/**
 * The party's level during a chapter: the previous chapter's milestone, else spread over the
 * story's level range ("1-5" over 4 chapters → 1, 2, 4, 5).
 */
export function chapterPartyLevel(story: StoryDoc, chapterId: string | undefined): number {
  const i = Math.max(
    0,
    story.chapters.findIndex((c) => c.id === chapterId),
  );
  for (let j = i - 1; j >= 0; j--) {
    const m = story.chapters[j]?.milestoneLevel;
    if (m) return m;
  }
  const [lo = 1, hi = lo] = (story.levelRange.match(/\d+/g) ?? []).map(Number);
  const n = story.chapters.length;
  const level = n > 1 ? lo + ((hi - lo) * i) / (n - 1) : lo;
  return Math.max(1, Math.min(20, Math.round(level)));
}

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
        <strong>💰 Loot if defeated</strong>
      </p>
      <ul className="plain">
        {loot.map((x, i) => {
          const item = x.magic
            ? magic.find((m) => m.name.toLowerCase() === x.name.toLowerCase())
            : undefined;
          return (
            <li key={`${x.name}-${i}`} className={x.magic ? 'story-loot-magic' : undefined}>
              {x.magic ? <span aria-hidden="true">✨ </span> : null}
              <strong>{x.name}</strong>
              {x.amount ? <span> ({x.amount})</span> : null}
              {x.droppedBy ? <span className="muted"> — from {x.droppedBy}</span> : null}
              {x.magic && <span className="chip chip-magic">magic item</span>}
              {campaignId && !COINS.test(`${x.name} ${x.amount}`) && (
                <GiveLootButton
                  campaignId={campaignId}
                  className="small story-loot-give"
                  label="🎁 Give"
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
