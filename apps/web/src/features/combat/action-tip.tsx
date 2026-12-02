'use client';

import type { SpellDef } from '@vtt/game-engine';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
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
const WIDTH = 280;

/** The first sentence of a text, at most about 160 characters (owner request 2026-12-02). */
export function firstSentence(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const m = /^.+?[.!?](?=\s|$)/.exec(flat);
  const one = m ? m[0] : flat;
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[,;:]$/, '')}…`;
}

export function spellTip(s: SpellDef, effect?: string): ActionTipInfo {
  const school = s.school.charAt(0).toUpperCase() + s.school.slice(1);
  return {
    title: s.name,
    kind: s.level === 0 ? `${school} cantrip` : `Level ${s.level} ${school}`,
    facts: [
      ['Range', s.range],
      ...(/^1 action$|^action$/i.test(s.castingTime)
        ? []
        : [['Cast', s.castingTime] as [string, string]]),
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
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // The anchor has no box of its own (display: contents): measure the chip inside it.
      const r = (ref.current?.firstElementChild ?? ref.current)?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(WIDTH, window.innerWidth - 16);
      // Beside the chip when there is room (the turn panel sits low and right), else above.
      const left =
        r.left - w - 10 >= 8 ? r.left - w - 10 : Math.min(r.right + 10, window.innerWidth - w - 8);
      const top = Math.max(8, Math.min(r.top - 40, window.innerHeight - 380));
      setPos({ left, top, width: w, maxHeight: window.innerHeight - top - 12 });
    }, DELAY_MS);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setPos(null);
  };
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
          <div className="action-tip" style={pos} role="tooltip">
            <strong className="action-tip-title">{info.title}</strong>
            {(() => {
              const line = [
                info.kind,
                ...(info.facts ?? []).map(([k, v]) => (v ? `${k} ${v}` : '')),
                ...(info.tags ?? []),
              ].filter(Boolean);
              return line.length ? (
                <span className="action-tip-kind">{line.join(' · ')}</span>
              ) : null;
            })()}
            {info.effect && <p className="action-tip-effect">{info.effect}</p>}
            {info.text && <p className="action-tip-text">{firstSentence(info.text)}</p>}
          </div>,
          host,
        )}
    </span>
  );
}
