import type { SpellDef } from '@vtt/game-engine';

/** One spell's SRD 5.2.1 entry: its details line and full description. */
export function SpellText({ spell }: { spell: SpellDef }) {
  return (
    <div className="small spell-text">
      <p className="muted">
        {spell.level === 0 ? `${spell.school} cantrip` : `Level ${spell.level} ${spell.school}`} ·
        Casting time: {spell.castingTime} · Range: {spell.range} · Components: {spell.components} ·
        Duration: {spell.duration}
      </p>
      {spell.description.split('\n').map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}
