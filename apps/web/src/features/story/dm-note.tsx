import { Icon } from '../ui/icon';
import type { ReactNode } from 'react';

/**
 * A DM-only note in its own red box (owner request 2026-11-18), so the DM spots it at a
 * glance and never reads it aloud by mistake. Purely visual: these texts only ever reach
 * the DM side (the server never sends the story or DM notes to players).
 */
export function DmNote({ label = 'DM note', children }: { label?: string; children: ReactNode }) {
  return (
    <div className="dm-note" role="note" aria-label={`${label} (DM only)`}>
      <span className="dm-note-tag">
        <span aria-hidden="true">
          <Icon name="lock" />
        </span>{' '}
        DM only · {label}
      </span>
      <div className="dm-note-body">{children}</div>
    </div>
  );
}
