'use client';

import { useLayoutEffect, useRef } from 'react';

/** What counts as "the chosen one" inside a menu or tab row. */
const ACTIVE = '[aria-current="page"], [aria-selected="true"], [aria-checked="true"], .on';

/**
 * The sliding pill (owner choice 2026-11-20): put this inside a menu or tab row (the row
 * needs `position: relative`, which the .has-pill class gives). One soft gold pill sits
 * behind the selected item and slides, with a small bounce, to whichever item is selected
 * next. It follows the row's size changes and selection changes by itself.
 */
export function SlidingPill() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current;
    const row = pill?.parentElement;
    if (!pill || !row) return;
    row.classList.add('has-pill');
    let first = true;
    const place = () => {
      const on = [...row.querySelectorAll<HTMLElement>(ACTIVE)].find(
        (el) => el !== pill && el.parentElement !== null && row.contains(el),
      );
      if (!on) {
        pill.style.opacity = '0';
        return;
      }
      const r = row.getBoundingClientRect();
      const b = on.getBoundingClientRect();
      // No slide on the very first placement: it just appears where it belongs.
      if (first) pill.style.transition = 'none';
      pill.style.opacity = '1';
      pill.style.width = `${b.width}px`;
      pill.style.height = `${b.height}px`;
      pill.style.transform = `translate(${b.left - r.left + row.scrollLeft}px, ${b.top - r.top + row.scrollTop}px)`;
      if (first) {
        void pill.offsetWidth; // apply the jump before turning the slide back on
        pill.style.transition = '';
        first = false;
      }
    };
    place();
    const watch = new MutationObserver(place);
    watch.observe(row, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-current', 'aria-selected', 'aria-checked', 'class'],
    });
    const resize = new ResizeObserver(place);
    resize.observe(row);
    return () => {
      watch.disconnect();
      resize.disconnect();
      row.classList.remove('has-pill');
    };
  }, []);
  return <span ref={ref} className="sliding-pill" aria-hidden="true" />;
}
