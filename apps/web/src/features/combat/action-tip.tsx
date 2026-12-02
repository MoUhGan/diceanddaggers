'use client';

import type { SpellDef } from '@vtt/game-engine';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';

/**
 * What an action does, on hover (owner request 2026-11-20: "when he hovers over a spell we
 * want to know what that spell can do"). Wraps an action chip; after a short pause a card
 * shows its details. It portals into the full-screen element when there is one, so it also
 * shows in full screen. Keyboard focus shows it too.
 */

export type ActionTipInfo = {
  title: string;
  /** e.g. "Level 1 Evocation" or "Melee attack". */
  kind?: string | undefined;
  /** Short facts: casting time, range, duration … */
  facts?: [string, string][] | undefined;
  tags?: string[] | undefined;
  /** What it does in play (damage, healing), in one line. */
  effect?: string | undefined;
  text?: string | undefined;
};

const DELAY_MS = 280;
/** Time to move the mouse from the name onto the card before it closes. */
const HIDE_MS = 250;
const WIDTH = 340;

export function spellTip(s: SpellDef, effect?: string): ActionTipInfo {
  const school = s.school.charAt(0).toUpperCase() + s.school.slice(1);
  return {
    title: s.name,
    kind: s.level === 0 ? `${school} cantrip` : `Level ${s.level} ${school}`,
    facts: [
      ['Casting time', s.castingTime],
      ['Range', s.range],
      ['Duration', s.duration],
      ['Components', s.components],
    ],
    tags: [s.concentration ? 'Concentration' : null, s.ritual ? 'Ritual' : null].filter(
      (x): x is string => !!x,
    ),
    effect,
    text: s.description,
  };
}

export function ActionTip({ info, children }: { info: ActionTipInfo; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const open = pos !== null;
  // The card is a React child of the anchor (through a portal), so moving onto it counts as
  // staying on the anchor: it stays open while the mouse is on the name or on the card.
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    if (open) return;
    timer.current = setTimeout(() => {
      // The anchor has no box of its own (display: contents): measure the name inside it.
      const r = (ref.current?.firstElementChild ?? ref.current)?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(WIDTH, window.innerWidth - 16);
      // Beside the name when there is room (the turn panel sits low and right), else after it.
      const left =
        r.left - w - 8 >= 8 ? r.left - w - 8 : Math.min(r.right + 8, window.innerWidth - w - 8);
      const maxHeight = Math.min(Math.round(window.innerHeight * 0.6), window.innerHeight - 16);
      const top = Math.max(8, Math.min(r.top - 40, window.innerHeight - maxHeight - 8));
      setPos({ left, top, width: w, maxHeight });
    }, DELAY_MS);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(null), HIDE_MS);
  };
  /** Clicks and presses on the card must not reach the action button it belongs to. */
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  const host =
    typeof document === 'undefined' ? null : (document.fullscreenElement ?? document.body);
  return (
    <span
      ref={ref}
      className="action-tip-anchor"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {pos &&
        host &&
        createPortal(
          <div
            className="action-tip"
            style={pos}
            role="tooltip"
            onClick={stop}
            onPointerDown={stop}
            onMouseDown={stop}
          >
            <strong className="action-tip-title">{info.title}</strong>
            {info.kind && <span className="action-tip-kind">{info.kind}</span>}
            {info.tags && info.tags.length > 0 && (
              <span className="action-tip-tags">
                {info.tags.map((t) => (
                  <span key={t} className="chip">
                    {t}
                  </span>
                ))}
              </span>
            )}
            {info.facts && info.facts.some(([, v]) => v) && (
              <dl className="action-tip-facts">
                {info.facts
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </dl>
            )}
            {info.effect && <p className="action-tip-effect">{info.effect}</p>}
            {info.text && <p className="action-tip-text">{info.text}</p>}
          </div>,
          host,
        )}
    </span>
  );
}
