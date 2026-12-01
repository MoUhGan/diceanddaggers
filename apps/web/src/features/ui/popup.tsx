'use client';

import { Icon } from './icon';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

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
  // Drawn at the end of the page, not inside the card or panel that opened it: a parent that
  // moves on hover or clips its overflow would otherwise cut the window off and make it jump.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  if (!host) return null;
  return createPortal(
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
    </div>,
    host,
  );
}
