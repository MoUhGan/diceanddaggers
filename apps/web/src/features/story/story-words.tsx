import { Icon } from '../ui/icon';
import { splitNames } from './npc-names';

/**
 * Story text for the DM's eye: people's names underlined (owner request 2026-12-20) and magic
 * item names highlighted.
 */
export function StoryWords({
  text,
  people,
  magic = [],
}: {
  text: string;
  people: string[];
  magic?: string[];
}) {
  const wanted = magic.map((n) => n.trim()).filter((n) => n.length >= 3);
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pieces = wanted.length
    ? text.split(new RegExp(`(${wanted.map(esc).join('|')})`, 'gi'))
    : [text];
  return (
    <>
      {pieces.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="story-magic-mark" title="Magic item">
            <Icon name="sparkles" />
            {p}
          </mark>
        ) : (
          splitNames(p, people).map((w, j) =>
            j % 2 === 1 ? (
              <span key={`${i}-${j}`} className="story-npc">
                {w}
              </span>
            ) : (
              w
            ),
          )
        ),
      )}
    </>
  );
}
