import { parseMonsterList, type MonsterDef } from '@vtt/game-engine';

/**
 * A compact SRD 5.2.1 stat block for the DM (never shown to players: it only appears inside
 * the DM's story and combat tools). Includes material from the System Reference Document
 * 5.2.1 by Wizards of the Coast LLC (CC-BY-4.0).
 */

const mod = (score: number) => {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
};
const ABILITY_ORDER = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

export function StatBlock({ monster: m }: { monster: MonsterDef }) {
  const sections: [string, string[]][] = [
    ['Traits', m.traits],
    ['Actions', m.actions],
    ['Bonus actions', m.bonusActions],
    ['Reactions', m.reactions],
    ['Legendary actions', m.legendaryActions],
  ];
  return (
    <div className="stat-block small" data-testid="stat-block">
      <p className="muted">
        {m.size} {m.type}
        {m.alignment ? `, ${m.alignment}` : ''}
      </p>
      <p className="stat-line">
        <span>
          <strong>AC</strong> {m.ac}
        </span>
        <span>
          <strong>HP</strong> {m.hp} ({m.hitDice})
        </span>
        <span>
          <strong>Speed</strong> {m.speed}
        </span>
        <span>
          <strong>CR</strong> {m.cr} ({m.xp.toLocaleString()} XP)
        </span>
      </p>
      <p className="stat-line">
        {ABILITY_ORDER.map((a) => (
          <span key={a}>
            <strong>{a.toUpperCase()}</strong> {m.abilities[a] ?? '—'}
            {m.abilities[a] !== undefined ? ` (${mod(m.abilities[a] ?? 10)})` : ''}
          </span>
        ))}
      </p>
      {sections
        .filter(([, list]) => list.length > 0)
        .map(([title, list]) => (
          <div key={title}>
            <p>
              <strong>{title}</strong>
            </p>
            <ul className="plain stat-actions">
              {list.map((line, i) => {
                const dot = line.indexOf('. ');
                return (
                  <li key={i}>
                    {dot > 0 && dot < 70 ? (
                      <>
                        <em>{line.slice(0, dot + 1)}</em>
                        {line.slice(dot + 1)}
                      </>
                    ) : (
                      line
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
    </div>
  );
}

/**
 * An encounter's monster text with each creature's stats one click away. An invented creature
 * shows a similar SRD creature's stats, marked as a stand-in (owner request 2026-11-22).
 */
export function EncounterMonsters({
  text,
  partyLevel,
}: {
  text: string;
  partyLevel?: number | undefined;
}) {
  const entries = parseMonsterList(text, partyLevel);
  if (entries.length === 0) return null;
  return (
    <ul className="plain encounter-monsters">
      {entries.map((e, i) => (
        <li key={`${e.label}-${i}`}>
          {e.monster ? (
            <details>
              <summary>
                {e.count > 1 ? `${e.count} × ` : ''}
                <strong>{e.standIn ? e.label : e.monster.name}</strong>{' '}
                <span className="muted">
                  AC {e.monster.ac} · HP {e.monster.hp} · CR {e.monster.cr}
                </span>
                {e.standIn && (
                  <span
                    className="chip chip-muted stand-in-chip"
                    title="Not in the SRD: these are the stats of a similar creature"
                  >
                    stats of {e.monster.name}
                  </span>
                )}
              </summary>
              <StatBlock monster={e.monster} />
            </details>
          ) : (
            <span>
              {e.count > 1 ? `${e.count} × ` : ''}
              {e.label} <span className="muted">(not a creature — no stats)</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
