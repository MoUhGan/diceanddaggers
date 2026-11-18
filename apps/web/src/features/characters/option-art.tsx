import type { ReactNode } from 'react';

/**
 * Example artwork for character-builder options (owner request 2026-11-17): small original
 * SVG emblems — a themed gradient scene with a symbol for each class, species and
 * background. Drawn for this project (no external or copyrighted images). Unknown ids
 * (homebrew) get a generic emblem built from their name.
 */

type Art = { from: string; to: string; symbol: ReactNode };

const S = {
  fill: 'none',
  stroke: '#fff',
  strokeWidth: 3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;
const F = { fill: '#fff' } as const;

const ART: Record<string, Art> = {
  // ---- classes ----
  barbarian: {
    from: '#7a1f1f',
    to: '#d9622b',
    symbol: (
      <g {...S}>
        <path d="M50 18 V82" />
        <path d="M50 24 C30 20 22 34 26 48 C34 42 42 42 50 44" {...F} />
        <path d="M50 24 C70 20 78 34 74 48 C66 42 58 42 50 44" {...F} />
      </g>
    ),
  },
  bard: {
    from: '#5b2a86',
    to: '#d65db1',
    symbol: (
      <g {...S}>
        <path d="M34 72 C24 72 24 58 36 56 C44 55 46 62 46 66 V28 L70 22 V58" />
        <circle cx="62" cy="62" r="8" {...F} />
        <circle cx="38" cy="66" r="8" {...F} />
      </g>
    ),
  },
  cleric: {
    from: '#8a6d1f',
    to: '#f4d35e',
    symbol: (
      <g {...S}>
        <circle cx="50" cy="50" r="12" {...F} />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
          <path key={a} d="M50 30 V20" transform={`rotate(${a} 50 50)`} />
        ))}
      </g>
    ),
  },
  druid: {
    from: '#1f5e3a',
    to: '#7cc36b',
    symbol: (
      <g {...S}>
        <path d="M50 80 C50 60 50 40 50 22 C70 30 76 52 62 66 C58 70 54 74 50 80" {...F} />
        <path d="M50 80 C34 70 28 54 38 40" />
        <path d="M50 80 V88" />
      </g>
    ),
  },
  fighter: {
    from: '#2e3b4e',
    to: '#8197b1',
    symbol: (
      <g {...S}>
        <path d="M30 26 H70 V50 C70 66 60 76 50 82 C40 76 30 66 30 50 Z" />
        <path d="M50 30 V74 M38 46 H62" />
      </g>
    ),
  },
  monk: {
    from: '#8c4a12',
    to: '#f2a541',
    symbol: (
      <g {...S}>
        <circle cx="50" cy="50" r="26" />
        <path d="M50 24 A13 13 0 0 1 50 50 A13 13 0 0 0 50 76 A26 26 0 0 1 50 24" {...F} />
      </g>
    ),
  },
  paladin: {
    from: '#1d3c78',
    to: '#e8c547',
    symbol: (
      <g {...S}>
        <path d="M50 16 V84 M36 32 H64" />
        <path d="M44 84 H56" />
        <circle cx="50" cy="32" r="18" strokeWidth={2} />
      </g>
    ),
  },
  ranger: {
    from: '#2d4a2b',
    to: '#a3b86c',
    symbol: (
      <g {...S}>
        <path d="M30 20 C54 30 54 70 30 80" />
        <path d="M30 20 V80" strokeWidth={1.5} />
        <path d="M24 50 H78 M70 44 L78 50 L70 56" />
      </g>
    ),
  },
  rogue: {
    from: '#1b1b2f',
    to: '#4a4e69',
    symbol: (
      <g {...S}>
        <path d="M30 70 L64 30 L72 22 L70 34 L36 74" {...F} />
        <path d="M28 64 L42 78" />
        <path d="M24 74 L30 80" />
      </g>
    ),
  },
  sorcerer: {
    from: '#7b113a',
    to: '#ff6b6b',
    symbol: (
      <g {...S}>
        <path
          d="M50 18 C64 34 70 46 64 62 C60 72 40 72 36 62 C32 52 40 44 44 36 C46 48 52 50 54 44 C58 36 54 26 50 18 Z"
          {...F}
        />
      </g>
    ),
  },
  warlock: {
    from: '#1e0b3a',
    to: '#6a3fb5',
    symbol: (
      <g {...S}>
        <path d="M22 50 C34 32 66 32 78 50 C66 68 34 68 22 50 Z" />
        <circle cx="50" cy="50" r="9" {...F} />
        <path d="M50 18 V26 M50 74 V82" />
      </g>
    ),
  },
  wizard: {
    from: '#14365c',
    to: '#5aa9e6',
    symbol: (
      <g {...S}>
        <path d="M26 74 C36 70 44 70 50 74 C56 70 64 70 74 74 V36 C64 32 56 32 50 36 C44 32 36 32 26 36 Z" />
        <path d="M50 36 V74" />
        <path
          d="M62 16 L64 22 L70 24 L64 26 L62 32 L60 26 L54 24 L60 22 Z"
          {...F}
          strokeWidth={1}
        />
      </g>
    ),
  },
  tinkerer: {
    from: '#4a3420',
    to: '#c98a3d',
    symbol: (
      <g {...S}>
        <circle cx="44" cy="54" r="12" />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
          <path key={a} d="M44 36 V40" transform={`rotate(${a} 44 54)`} strokeWidth={5} />
        ))}
        <circle cx="68" cy="32" r="7" />
        <path d="M60 80 L78 62" />
      </g>
    ),
  },
  // ---- species ----
  dragonborn: {
    from: '#6b1010',
    to: '#e4572e',
    symbol: (
      <g {...S}>
        <path
          d="M26 64 C30 40 50 26 74 30 C66 36 64 42 66 48 C58 46 52 52 54 60 C46 58 40 66 42 74 C36 70 30 68 26 64 Z"
          {...F}
        />
        <circle cx="62" cy="38" r="2" fill="#6b1010" stroke="none" />
      </g>
    ),
  },
  dwarf: {
    from: '#4b3621',
    to: '#a47148',
    symbol: (
      <g {...S}>
        <path d="M24 74 L40 40 L50 54 L60 34 L78 74 Z" {...F} />
        <path d="M44 74 L50 64 L56 74" stroke="#4b3621" />
      </g>
    ),
  },
  elf: {
    from: '#134e4a',
    to: '#5eead4',
    symbol: (
      <g {...S}>
        <path d="M50 20 C66 36 66 64 50 80 C34 64 34 36 50 20 Z" {...F} />
        <path d="M50 28 V74" stroke="#134e4a" strokeWidth={2} />
      </g>
    ),
  },
  gnome: {
    from: '#5b3e8e',
    to: '#f4a259',
    symbol: (
      <g {...S}>
        <path d="M34 70 L50 22 L66 70 Z" {...F} />
        <path d="M28 70 H72" />
        <circle cx="50" cy="22" r="4" {...F} />
      </g>
    ),
  },
  goliath: {
    from: '#334155',
    to: '#94a3b8',
    symbol: (
      <g {...S}>
        <path d="M18 78 L44 26 L58 50 L66 40 L84 78 Z" {...F} />
        <path d="M38 38 L44 26 L50 38" stroke="#334155" />
      </g>
    ),
  },
  halfling: {
    from: '#3f6212',
    to: '#facc15',
    symbol: (
      <g {...S}>
        <path d="M22 70 C30 48 70 48 78 70 Z" {...F} />
        <circle cx="50" cy="62" r="6" fill="#3f6212" stroke="none" />
        <path d="M30 30 C40 24 46 30 50 38" />
      </g>
    ),
  },
  human: {
    from: '#1e3a8a',
    to: '#60a5fa',
    symbol: (
      <g {...S}>
        <circle cx="50" cy="38" r="12" {...F} />
        <path d="M28 80 C28 62 38 54 50 54 C62 54 72 62 72 80" {...F} />
      </g>
    ),
  },
  orc: {
    from: '#14532d',
    to: '#65a30d',
    symbol: (
      <g {...S}>
        <path d="M30 40 C30 70 70 70 70 40" />
        <path d="M38 58 L36 40 L44 54 Z" {...F} />
        <path d="M62 58 L64 40 L56 54 Z" {...F} />
      </g>
    ),
  },
  tiefling: {
    from: '#4c0519',
    to: '#be123c',
    symbol: (
      <g {...S}>
        <path d="M36 62 C22 52 24 30 38 22 C32 36 38 46 46 52" {...F} />
        <path d="M64 62 C78 52 76 30 62 22 C68 36 62 46 54 52" {...F} />
        <path d="M44 78 C46 70 54 70 56 78" />
      </g>
    ),
  },
  forged: {
    from: '#3f3f46',
    to: '#b08d57',
    symbol: (
      <g {...S}>
        <rect x="32" y="26" width="36" height="44" rx="6" />
        <path d="M40 42 H48 M52 42 H60 M42 58 H58" />
        {[
          [36, 30],
          [64, 30],
          [36, 66],
          [64, 66],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="1.8" {...F} />
        ))}
      </g>
    ),
  },
  // ---- backgrounds ----
  acolyte: {
    from: '#713f12',
    to: '#fbbf24',
    symbol: (
      <g {...S}>
        <path d="M40 76 V40 C40 30 60 30 60 40 V76" />
        <path d="M50 60 C44 54 48 46 50 42 C52 46 56 54 50 60 Z" {...F} />
        <path d="M34 76 H66" />
      </g>
    ),
  },
  criminal: {
    from: '#18181b',
    to: '#52525b',
    symbol: (
      <g {...S}>
        <circle cx="42" cy="44" r="12" />
        <path d="M51 53 L74 76 M64 66 L70 60 M70 72 L76 66" />
      </g>
    ),
  },
  sage: {
    from: '#1e3a5f',
    to: '#a78bfa',
    symbol: (
      <g {...S}>
        <path d="M32 24 H62 L68 30 V76 H32 Z" />
        <path d="M40 40 H60 M40 50 H60 M40 60 H54" />
      </g>
    ),
  },
  soldier: {
    from: '#3b3b1f',
    to: '#a3a35c',
    symbol: (
      <g {...S}>
        <path d="M30 70 L70 30 M70 70 L30 30" />
        <path d="M24 64 L36 76 M64 24 L76 36 M76 64 L64 76 M36 24 L24 36" />
      </g>
    ),
  },
};

/** A stable colour pair for homebrew options, from the name. */
function hashArt(name: string): Art {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return {
    from: `hsl(${h} 45% 25%)`,
    to: `hsl(${(h + 40) % 360} 60% 55%)`,
    symbol: (
      <text x="50" y="62" textAnchor="middle" fontSize="34" fontWeight="700" fill="#fff">
        {name.trim().charAt(0).toUpperCase() || '?'}
      </text>
    ),
  };
}

export function OptionArt({ id, name }: { id: string; name: string }) {
  const art = ART[id] ?? hashArt(name);
  const gid = `art-${id}`;
  return (
    <svg className="option-art" viewBox="0 0 100 100" role="img" aria-label={`${name} emblem`}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={art.from} />
          <stop offset="1" stopColor={art.to} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="14" fill={`url(#${gid})`} />
      <circle
        cx="50"
        cy="50"
        r="40"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.25"
        strokeWidth="1.5"
      />
      {art.symbol}
    </svg>
  );
}
