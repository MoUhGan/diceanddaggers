import type { StoryChapter, StoryDoc } from '@vtt/shared';
import type { ReactNode } from 'react';
import { DmNote } from './dm-note';
import { MilestoneButton } from './milestone';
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
}: {
  /** Table view: a control per encounter (e.g. "Run this encounter"), given its monster text. */
  encounterAction?: (monsters: string) => ReactNode;
  /** Set for the DM: shows the milestone button. */
  campaignId?: string;
  chapter: StoryChapter;
  /** Campaign-wide NPCs to list with this chapter's (the table view wants them). */
  recurringNpcs?: StoryDoc['npcs'];
  /** Open every part (handy when there is room). */
  openParts?: boolean;
}) {
  const npcs = [...c.npcs, ...recurringNpcs];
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
      {c.summary && <p className="story-text">{c.summary}</p>}

      {c.scenes.length > 0 && (
        <details className="fold" open>
          <summary>Scenes ({c.scenes.length})</summary>
          <ol className="story-list story-scenes">
            {c.scenes.map((sc) => (
              <li key={sc.id ?? sc.title}>
                <strong>{sc.title}</strong>
                {sc.description && <p className="story-text">{sc.description}</p>}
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
                {l.dmNotes && <DmNote>{l.dmNotes}</DmNote>}
                {l.encounters.map((e) => (
                  <div key={e.id ?? e.name} className="story-encounter">
                    <p>
                      ⚔ <strong>{e.name}</strong>
                      {e.difficulty ? ` (${e.difficulty})` : ''}
                    </p>
                    {e.monsters && <EncounterMonsters text={e.monsters} />}
                    {e.monsters && encounterAction?.(e.monsters)}
                    {e.notes && <DmNote label="Tactics">{e.notes}</DmNote>}
                  </div>
                ))}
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
                {n.secret && <DmNote label="Secret">{n.secret}</DmNote>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {c.items.length > 0 && (
        <details className="fold" open={openParts}>
          <summary>Items ({c.items.length})</summary>
          <ul className="plain story-list">
            {c.items.map((it) => (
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
                  <p>{s.text}</p>
                  {s.howToFind && <p className="muted">Found by: {s.howToFind}</p>}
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
