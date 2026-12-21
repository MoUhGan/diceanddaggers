import type { StoryBattleHelp, StorySceneHelp } from '@vtt/shared';
import type { ReactNode } from 'react';
import { Icon } from '../ui/icon';

/** The parts of the DM help, in the order a DM needs them. */
export const HELP_LABELS = {
  now: 'What to do now',
  stuck: 'If they get stuck',
  offTrack: 'If they go off track',
  rolls: 'Rolls',
  run: 'Running the fight',
  adjust: 'Too hard or too easy?',
} as const;
type HelpKey = keyof typeof HELP_LABELS;

/**
 * Short coaching for the DM beside a scene or a battle (owner request 2026-12-20), folded away
 * until wanted. Shows nothing when there is none (older stories). DM only, like the story.
 */
export function DmHelp({
  help,
  open = false,
  mark = (text) => text,
}: {
  help: StorySceneHelp | StoryBattleHelp;
  open?: boolean;
  /** Marks names in the text. */
  mark?: (text: string) => ReactNode;
}) {
  const parts = (Object.entries(help) as [HelpKey, string][]).filter(([, text]) => text);
  if (parts.length === 0) return null;
  return (
    <details className="dm-help" open={open}>
      <summary>
        <Icon name="lightbulb" /> DM help
      </summary>
      <dl>
        {parts.map(([k, text]) => (
          <div key={k}>
            <dt>{HELP_LABELS[k]}</dt>
            <dd>{mark(text)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
