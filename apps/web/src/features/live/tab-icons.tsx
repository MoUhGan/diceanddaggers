/**
 * Line icons for the table's side tabs (owner request 2026-11-18: icons, no text).
 * 24×24, stroke = currentColor so they follow the theme and the selected state.
 */
import type { ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  party: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" />
      <circle cx="17" cy="9" r="2.6" />
      <path d="M16.5 14.2c2.6.2 4.5 2.1 4.5 4.8" />
    </>
  ),
  combat: (
    <>
      <path d="M4 4l9.5 9.5M4 4h3.5L15 11.5M4 4v3.5L11.5 15" />
      <path d="M20 4l-9.5 9.5M20 4h-3.5L9 11.5M20 4v3.5L12.5 15" />
      <path d="M7 17l-2.5 2.5M17 17l2.5 2.5M8.5 15.5L6 18M15.5 15.5L18 18" />
    </>
  ),
  dice: (
    <>
      <path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" />
      <path d="M12 7.5l4.2 7.3H7.8z" />
      <path d="M12 2.8v4.7M4 7.4l3.8 7.4M20 7.4l-3.8 7.4M7.8 14.8L12 21.2l4.2-6.4" />
    </>
  ),
  chat: (
    <>
      <path d="M4 5.5h16v10H10l-4.5 3.5v-3.5H4z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </>
  ),
  map: (
    <>
      <path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </>
  ),
  keeper: (
    <>
      <path d="M12.7 19a2 2 0 0 0 1.4-.6l6.2-6.2a6 6 0 0 0-8.5-8.5l-6.2 6.2a2 2 0 0 0-.6 1.4V18a1 1 0 0 0 1 1z" />
      <path d="M16 8 2 22" />
      <path d="M17.5 15H9" />
    </>
  ),
  story: (
    <>
      <path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z" />
      <path d="M12 6.5v13" />
    </>
  ),
};

export function TabIcon({ name }: { name: string }) {
  return (
    <svg
      className="tab-icon"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
