'use client';

import { Icon } from './icon';
import { useEffect, type ReactNode } from 'react';

/**
 * A pop-up window over the page (owner request 2026-11-20: long forms open as pop-ups so
 * pages fit one screen). Closes with ✕, Escape or a click outside.
 */
export function Popup({
  label,
  onClose,
  wide = false,
  children,
}: {
  label: string;
  onClose: () => void;
  /** A wider window, for long previews. */
  wide?: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="notice-backdrop fate-light" onClick={onClose}>
      <div
        className={`dash-modal${wide ? ' dash-modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="notice-x" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
        {children}
      </div>
    </div>
  );
}
