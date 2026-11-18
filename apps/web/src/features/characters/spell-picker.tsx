'use client';

import type { SpellDef } from '@vtt/game-engine';
import { useState } from 'react';
import { SpellText } from './spell-text';

/**
 * A pick-N grid of spell cards (character builder, level-up wizard). Each card shows the
 * spell's level, school, casting time and range, with Concentration/Ritual tags; the ⓘ
 * button opens its full SRD entry in place. A counter shows how many are chosen.
 */
export function SpellPicker({
  options,
  selected,
  max,
  onChange,
  label,
}: {
  options: SpellDef[];
  selected: string[];
  max: number;
  onChange: (ids: string[]) => void;
  label: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const full = selected.length >= max;
  return (
    <fieldset className="spell-picker">
      <legend>{label}</legend>
      <div className="spell-count" aria-live="polite">
        <span>
          <strong>{selected.length}</strong> of {max} chosen
        </span>
        <span className="spell-count-bar" aria-hidden="true">
          <span style={{ width: `${max ? Math.min(100, (selected.length / max) * 100) : 0}%` }} />
        </span>
      </div>
      <ul className="plain spell-grid">
        {options.map((s) => {
          const on = selected.includes(s.id);
          const locked = !on && full;
          return (
            <li
              key={s.id}
              className={`spell-card${on ? ' picked' : ''}${locked ? ' locked' : ''}${open === s.id ? ' open' : ''}`}
            >
              <label className="spell-card-main">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={locked}
                  onChange={() =>
                    onChange(on ? selected.filter((x) => x !== s.id) : [...selected, s.id])
                  }
                />
                <span className="spell-level" aria-hidden="true">
                  {s.level === 0 ? 'C' : s.level}
                </span>
                <span className="spell-body">
                  <strong className="spell-name">{s.name}</strong>
                  <span className="spell-meta">
                    {s.level === 0 ? 'Cantrip' : `Level ${s.level}`} · {s.school} · {s.castingTime}{' '}
                    · {s.range}
                  </span>
                  {(s.concentration || s.ritual) && (
                    <span className="spell-tags">
                      {s.concentration && <span className="spell-tag">Concentration</span>}
                      {s.ritual && <span className="spell-tag">Ritual</span>}
                    </span>
                  )}
                </span>
              </label>
              <button
                type="button"
                className="spell-info"
                aria-expanded={open === s.id}
                aria-label={`About ${s.name}`}
                onClick={() => setOpen(open === s.id ? null : s.id)}
              >
                {open === s.id ? '×' : 'i'}
              </button>
              {open === s.id && (
                <div className="spell-desc">
                  <SpellText spell={s} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
