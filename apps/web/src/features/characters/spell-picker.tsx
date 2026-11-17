'use client';

import type { SpellDef } from '@vtt/game-engine';
import { SpellText } from './spell-text';

/** A pick-N list of spells, each with its full SRD entry one click away. */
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
  return (
    <fieldset>
      <legend>
        {label} ({selected.length} of {max})
      </legend>
      <ul className="plain spell-list">
        {options.map((s) => {
          const on = selected.includes(s.id);
          return (
            <li key={s.id}>
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && selected.length >= max}
                  onChange={() =>
                    onChange(on ? selected.filter((x) => x !== s.id) : [...selected, s.id])
                  }
                />{' '}
                <strong>{s.name}</strong>{' '}
                <span className="muted small">
                  {s.school}
                  {s.concentration ? ' · Concentration' : ''}
                  {s.ritual ? ' · Ritual' : ''}
                </span>
              </label>
              <details>
                <summary className="small">About {s.name}</summary>
                <SpellText spell={s} />
              </details>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
