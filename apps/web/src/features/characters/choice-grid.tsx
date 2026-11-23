'use client';

import {
  Children,
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';

/**
 * A grid of option cards whose details slide out right under the PICKED card's row (owner
 * request 2026-11-18), with a notch pointing at the card — instead of appearing at the
 * bottom of the page. Children: the cards (any elements), plus one <ChoiceDetail>.
 * The number of columns is read from the grid itself, so it follows the layout at any width.
 */
export function ChoiceDetail({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function ChoiceGrid({
  selectedIndex,
  label,
  children,
  columns,
}: {
  /** A fixed number of columns (e.g. 2 for four cards, so the rows are even). */
  columns?: number | undefined;
  /** Index of the picked card among the cards, or -1. */
  selectedIndex: number;
  /** Accessible name for the detail panel ("Barbarian details"). */
  label?: string | undefined;
  children: ReactNode;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(3);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => {
      const n = getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length;
      setCols(Math.max(1, n));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const all = Children.toArray(children);
  const detail = all.find(
    (c): c is ReactElement<{ children: ReactNode }> => isValidElement(c) && c.type === ChoiceDetail,
  );
  const cards = all.filter((c) => !(isValidElement(c) && c.type === ChoiceDetail));
  const hasDetail = selectedIndex >= 0 && !!detail && !!detail.props.children;
  // The detail goes after the last card of the picked card's row.
  const rowEnd = hasDetail
    ? Math.min(cards.length - 1, (Math.floor(selectedIndex / cols) + 1) * cols - 1)
    : -1;
  const col = selectedIndex % cols;

  return (
    <div
      className="choice-grid"
      ref={grid}
      style={
        columns
          ? {
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              maxWidth: `${columns * 17}rem`,
            }
          : undefined
      }
    >
      {cards.flatMap((card, i) =>
        i === rowEnd
          ? [
              card,
              <div
                // A new key per pick replays the slide-out.
                key={`detail-${selectedIndex}`}
                className="choice-detail"
                role="region"
                aria-label={label}
                aria-live="polite"
                style={{ '--cols': cols, '--col': col } as CSSProperties}
              >
                <div className="choice-detail-inner">{detail?.props.children}</div>
              </div>,
            ]
          : [card],
      )}
    </div>
  );
}
