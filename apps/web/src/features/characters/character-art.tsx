'use client';

import { Icon } from '../ui/icon';
import { useId } from 'react';

/**
 * Animated cartoon characters for the character builder (owner request 2026-11-18).
 * Original SVG art drawn for this project: a SPECIES body (skin, hair, ears, horns, beard…)
 * dressed in a CLASS or BACKGROUND outfit with its prop (axe, lute, fireball…). Gentle CSS
 * animations (breathing, blinking, flames, glows) live in globals.css (`.ca-*`) and stop
 * for people who prefer reduced motion. Unknown (homebrew) ids get a look from their name.
 */

type HairStyle = 'short' | 'long' | 'curly' | 'none' | 'crest';
type Extra = 'beard' | 'horns' | 'tusks' | 'snout' | 'metal' | 'marks' | 'nose' | 'tail';
type Look = {
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  ears: 'round' | 'pointed' | 'big' | 'none';
  extra?: Extra[];
  scale: number;
};

const LOOKS: Record<string, Look> = {
  human: { skin: '#e0ac85', hair: '#6b4226', hairStyle: 'short', ears: 'round', scale: 1 },
  elf: { skin: '#f1d3b8', hair: '#e8d27a', hairStyle: 'long', ears: 'pointed', scale: 1 },
  dwarf: {
    skin: '#d9a07b',
    hair: '#b5522e',
    hairStyle: 'short',
    ears: 'round',
    extra: ['beard'],
    scale: 0.86,
  },
  gnome: {
    skin: '#f0c4a0',
    hair: '#e5e7eb',
    hairStyle: 'curly',
    ears: 'big',
    extra: ['nose'],
    scale: 0.78,
  },
  halfling: { skin: '#e8b98f', hair: '#7a4a24', hairStyle: 'curly', ears: 'round', scale: 0.8 },
  goliath: {
    skin: '#9aa5b1',
    hair: '#555',
    hairStyle: 'none',
    ears: 'round',
    extra: ['marks'],
    scale: 1.07,
  },
  orc: {
    skin: '#7fa05a',
    hair: '#1f1f1f',
    hairStyle: 'long',
    ears: 'pointed',
    extra: ['tusks'],
    scale: 1.03,
  },
  tiefling: {
    skin: '#c2556a',
    hair: '#2b1b3d',
    hairStyle: 'long',
    ears: 'pointed',
    extra: ['horns', 'tail'],
    scale: 1,
  },
  dragonborn: {
    skin: '#c0392b',
    hair: '#8e2a20',
    hairStyle: 'crest',
    ears: 'none',
    extra: ['snout'],
    scale: 1.05,
  },
  forged: {
    skin: '#8a8f98',
    hair: '#5c616b',
    hairStyle: 'none',
    ears: 'none',
    extra: ['metal'],
    scale: 1.02,
  },
};

type Prop =
  | 'axe'
  | 'lute'
  | 'sun'
  | 'leaf-staff'
  | 'sword-shield'
  | 'holy-sword'
  | 'fists'
  | 'bow'
  | 'daggers'
  | 'fire'
  | 'orb'
  | 'crystal-staff'
  | 'wrench'
  | 'candle'
  | 'key'
  | 'book'
  | 'spear'
  | 'pack';
type Outfit = {
  body: string;
  trim: string;
  bareArms?: boolean;
  robe?: boolean;
  head?: 'wizard' | 'hood' | 'helmet' | 'goggles' | 'headband' | 'circlet';
  hood?: string;
  cape?: string;
  mask?: boolean;
  raise?: boolean;
  prop: Prop;
};

const OUTFITS: Record<string, Outfit> = {
  // classes
  barbarian: { body: '#7c4a2a', trim: '#c9a46b', bareArms: true, prop: 'axe' },
  bard: { body: '#7b3fa0', trim: '#f2c14e', prop: 'lute' },
  cleric: {
    body: '#f3efe0',
    trim: '#d4a72c',
    robe: true,
    head: 'circlet',
    raise: true,
    prop: 'sun',
  },
  druid: { body: '#3f7d3a', trim: '#a3c76d', robe: true, prop: 'leaf-staff' },
  fighter: { body: '#5b6b7d', trim: '#3a6ea5', head: 'helmet', prop: 'sword-shield' },
  monk: { body: '#e07a1f', trim: '#7a2f0f', head: 'headband', prop: 'fists' },
  paladin: {
    body: '#d9dee6',
    trim: '#d4a72c',
    head: 'helmet',
    cape: '#a3242b',
    prop: 'holy-sword',
  },
  ranger: { body: '#4b6b35', trim: '#7a5a33', head: 'hood', hood: '#3c5a2a', prop: 'bow' },
  rogue: {
    body: '#2b2d42',
    trim: '#6c757d',
    head: 'hood',
    hood: '#1f2030',
    mask: true,
    prop: 'daggers',
  },
  sorcerer: { body: '#b02e3c', trim: '#f6a623', robe: true, raise: true, prop: 'fire' },
  warlock: {
    body: '#3a1e5c',
    trim: '#7cfc9a',
    robe: true,
    head: 'hood',
    hood: '#2a1545',
    raise: true,
    prop: 'orb',
  },
  wizard: { body: '#2f4e8c', trim: '#f2d16b', robe: true, head: 'wizard', prop: 'crystal-staff' },
  tinkerer: { body: '#8a5a2b', trim: '#d9a441', head: 'goggles', prop: 'wrench' },
  // backgrounds
  acolyte: { body: '#c7b48a', trim: '#7a5a33', robe: true, prop: 'candle' },
  criminal: { body: '#333338', trim: '#9a9aa5', head: 'hood', hood: '#26262b', prop: 'key' },
  sage: { body: '#4a5a8a', trim: '#c9b37a', robe: true, prop: 'book' },
  soldier: { body: '#6b6b3a', trim: '#a33a2a', head: 'helmet', prop: 'spear' },
  // nothing chosen yet
  adventurer: { body: '#8b6b4a', trim: '#d6b98c', prop: 'pack' },
};

const hashOf = (s: string) => {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 3600;
  return h;
};
const hsl = (h: number, s: number, l: number) => `hsl(${h % 360} ${s}% ${l}%)`;

function lookFor(id: string | undefined, name: string): Look {
  if (id && LOOKS[id]) return LOOKS[id];
  if (!id) return LOOKS.human as Look;
  const h = hashOf(id || name);
  return { ...(LOOKS.human as Look), skin: hsl(h, 40, 65), hair: hsl(h + 180, 45, 30) };
}
function outfitFor(id: string | undefined, name: string): Outfit {
  if (id && OUTFITS[id]) return OUTFITS[id];
  if (!id) return OUTFITS.adventurer as Outfit;
  const h = hashOf(id || name);
  return { body: hsl(h, 45, 38), trim: hsl(h + 40, 70, 65), prop: 'pack' };
}

const RAISED: [number, number] = [70, 50];
const LOWERED: [number, number] = [67, 71];

function PropArt({ prop, o, hand }: { prop: Prop; o: Outfit; hand: [number, number] }) {
  const [hx, hy] = hand;
  switch (prop) {
    case 'axe':
      return (
        <g className="ca-sway">
          <line
            x1="63"
            y1="88"
            x2="70"
            y2="40"
            stroke="#6b4423"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <path
            d="M70 43 Q84 40 81 55 Q75 50 70 52 Z"
            fill="#cfd6de"
            stroke="#7b8794"
            strokeWidth="0.8"
          />
          <path
            d="M70 43 Q61 41 62 50 Q66 48 70 49 Z"
            fill="#cfd6de"
            stroke="#7b8794"
            strokeWidth="0.8"
          />
        </g>
      );
    case 'lute':
      return (
        <g>
          <line
            x1="49"
            y1="65"
            x2="64"
            y2="52"
            stroke="#7a4b22"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <ellipse cx="45" cy="70" rx="7" ry="8.5" fill="#b7793e" stroke="#7a4b22" />
          <circle cx="45.5" cy="69" r="2" fill="#3b2410" />
          <g className="ca-float">
            <text x="73" y="38" fontSize="10" fill={o.trim}>
              <Icon name="music" />
            </text>
          </g>
          <g className="ca-float ca-delay">
            <text x="24" y="32" fontSize="9" fill={o.trim}>
              <Icon name="music" />
            </text>
          </g>
        </g>
      );
    case 'sun':
      return (
        <g>
          <circle className="ca-glow" cx={hx} cy={hy - 5} r="10" fill="#ffe27a" opacity="0.4" />
          <circle cx={hx} cy={hy - 5} r="5" fill="#ffd54a" stroke="#b8860b" strokeWidth="0.8" />
        </g>
      );
    case 'leaf-staff':
      return (
        <g>
          <line
            x1="68"
            y1="92"
            x2="71"
            y2="36"
            stroke="#6b4423"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <ellipse cx="68" cy="36" rx="3.5" ry="2" fill="#7cc36b" transform="rotate(-30 68 36)" />
          <ellipse cx="74" cy="38" rx="3.5" ry="2" fill="#5ea84f" transform="rotate(30 74 38)" />
          <g className="ca-float">
            <ellipse cx="27" cy="40" rx="3" ry="1.7" fill="#a3c76d" />
          </g>
        </g>
      );
    case 'sword-shield':
    case 'holy-sword':
      return (
        <g>
          {prop === 'holy-sword' && (
            <ellipse
              className="ca-glow"
              cx="69"
              cy="54"
              rx="5"
              ry="16"
              fill="#fff3b0"
              opacity="0.5"
            />
          )}
          <line
            x1="67"
            y1="70"
            x2="70"
            y2="39"
            stroke="#dfe6ee"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="63"
            y1="66.5"
            x2="72"
            y2="65.5"
            stroke={o.trim}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {prop === 'sword-shield' && (
            <g>
              <circle cx="32" cy="70" r="9" fill={o.trim} stroke="#e8edf2" strokeWidth="1.5" />
              <path d="M32 64 V76 M27 70 H37" stroke="#e8edf2" strokeWidth="1.5" />
            </g>
          )}
        </g>
      );
    case 'fists':
      return (
        <g>
          <g className="ca-float">
            <circle cx="76" cy="62" r="2.6" fill="#7fdcff" />
          </g>
          <g className="ca-float ca-delay">
            <circle cx="24" cy="60" r="2.2" fill="#7fdcff" />
          </g>
        </g>
      );
    case 'bow':
      return (
        <g>
          <path
            d="M37 50 Q21 71 37 92"
            fill="none"
            stroke="#7a4b22"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <line x1="37" y1="50" x2="37" y2="92" stroke="#e6e0d0" strokeWidth="0.7" />
        </g>
      );
    case 'daggers':
      return (
        <g className="ca-sway">
          <line
            x1={hx}
            y1={hy}
            x2={hx + 5}
            y2={hy - 9}
            stroke="#dfe6ee"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <line
            x1="33"
            y1="72"
            x2="28"
            y2="63"
            stroke="#dfe6ee"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </g>
      );
    case 'fire':
      return (
        <g>
          <g className="ca-flicker">
            <path
              d={`M${hx} ${hy - 18} Q${hx + 8} ${hy - 9} ${hx + 4} ${hy - 3} Q${hx} ${hy + 1} ${hx - 4} ${hy - 3} Q${hx - 7} ${hy - 9} ${hx} ${hy - 18} Z`}
              fill="#ff7a1a"
            />
            <path
              d={`M${hx} ${hy - 11} Q${hx + 3.5} ${hy - 6} ${hx + 1.5} ${hy - 3} Q${hx} ${hy - 1.5} ${hx - 1.5} ${hy - 3} Q${hx - 3} ${hy - 6} ${hx} ${hy - 11} Z`}
              fill="#ffe066"
            />
          </g>
          <g className="ca-float">
            <circle cx={hx - 6} cy={hy - 16} r="1" fill="#ffb347" />
          </g>
        </g>
      );
    case 'orb':
      return (
        <g className="ca-hover">
          <circle className="ca-glow" cx={hx} cy={hy - 7} r="10" fill={o.trim} opacity="0.4" />
          <circle cx={hx} cy={hy - 7} r="5.5" fill="#9b5de5" stroke={o.trim} strokeWidth="1.2" />
        </g>
      );
    case 'crystal-staff':
      return (
        <g>
          <line
            x1="68"
            y1="92"
            x2="71"
            y2="36"
            stroke="#6b4423"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle className="ca-glow" cx="71" cy="31" r="8" fill="#9be7ff" opacity="0.45" />
          <path
            d="M71 24 L75 31 L71 38 L67 31 Z"
            fill="#7fdcff"
            stroke="#e0f7ff"
            strokeWidth="0.8"
          />
          <g className="ca-float">
            <path d="M26 34 l1 2.5 2.5 1 -2.5 1 -1 2.5 -1 -2.5 -2.5 -1 2.5 -1 Z" fill="#f2d16b" />
          </g>
        </g>
      );
    case 'wrench':
      return (
        <g>
          <line
            x1={hx}
            y1={hy}
            x2={hx + 6}
            y2={hy - 11}
            stroke="#9aa5b1"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx={hx + 7} cy={hy - 13} r="3" fill="none" stroke="#9aa5b1" strokeWidth="2.2" />
          <g className="ca-spin">
            <circle
              cx="27"
              cy="38"
              r="5"
              fill="none"
              stroke={o.trim}
              strokeWidth="2.4"
              strokeDasharray="2.2 1.6"
            />
            <circle cx="27" cy="38" r="2" fill={o.trim} />
          </g>
        </g>
      );
    case 'candle':
      return (
        <g>
          <rect x={hx - 2} y={hy - 11} width="4" height="10" rx="1" fill="#f7f1dc" />
          <g className="ca-flicker">
            <ellipse cx={hx} cy={hy - 14} rx="2" ry="3.4" fill="#ffb02e" />
          </g>
          <circle className="ca-glow" cx={hx} cy={hy - 14} r="6" fill="#ffe27a" opacity="0.35" />
        </g>
      );
    case 'key':
      return (
        <g className="ca-sway">
          <circle cx={hx + 3} cy={hy - 7} r="3" fill="none" stroke="#f2c14e" strokeWidth="1.8" />
          <line
            x1={hx + 2}
            y1={hy - 4}
            x2={hx - 1}
            y2={hy + 5}
            stroke="#f2c14e"
            strokeWidth="1.8"
          />
          <circle cx="58" cy="72" r="3" fill="#a07a3a" />
        </g>
      );
    case 'book':
      return (
        <g>
          <path
            d="M40 66 Q45 63 50 66 Q55 63 60 66 V75 Q55 72 50 75 Q45 72 40 75 Z"
            fill="#f7f1dc"
            stroke="#7a5a33"
            strokeWidth="1"
          />
          <line x1="50" y1="66" x2="50" y2="75" stroke="#7a5a33" strokeWidth="0.8" />
        </g>
      );
    case 'spear':
      return (
        <g>
          <line
            x1="67"
            y1="92"
            x2="71"
            y2="28"
            stroke="#6b4423"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path d="M71 21 L74 29 L68 29 Z" fill="#cfd6de" />
          <g className="ca-sway">
            <path d="M71 31 L80 33 L71 36 Z" fill={o.trim} />
          </g>
        </g>
      );
    case 'pack':
      return null;
  }
}

function Hair({ look }: { look: Look }) {
  const c = look.hair;
  switch (look.hairStyle) {
    case 'short':
      return <path d="M36 36 Q36 21 50 21 Q64 21 64 36 Q60 28 50 29 Q40 28 36 36 Z" fill={c} />;
    case 'long':
      return (
        <g fill={c}>
          <path d="M36 36 Q36 21 50 21 Q64 21 64 36 Q60 28 50 29 Q40 28 36 36 Z" />
          <path d="M36 33 Q33 49 37 56 L40.5 56 Q38.5 44 39.5 33 Z" />
          <path d="M64 33 Q67 49 63 56 L59.5 56 Q61.5 44 60.5 33 Z" />
        </g>
      );
    case 'curly':
      return (
        <g fill={c}>
          {[
            [38, 27],
            [43, 23.5],
            [50, 22],
            [57, 23.5],
            [62, 27],
          ].map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="5" />
          ))}
        </g>
      );
    case 'crest':
      return <path d="M42 25 L45 13 L49 23 L53 12 L57 23 L60 15 L59 26 Z" fill={c} />;
    case 'none':
      return null;
  }
}

function Ears({ look }: { look: Look }) {
  const s = look.skin;
  switch (look.ears) {
    case 'round':
      return (
        <g fill={s}>
          <circle cx="36" cy="38" r="3.5" />
          <circle cx="64" cy="38" r="3.5" />
        </g>
      );
    case 'pointed':
      return (
        <g fill={s}>
          <path d="M37.5 35 L27 29 L37.5 41 Z" />
          <path d="M62.5 35 L73 29 L62.5 41 Z" />
        </g>
      );
    case 'big':
      return (
        <g fill={s}>
          <path d="M37.5 34 L22 27 L37.5 42 Z" />
          <path d="M62.5 34 L78 27 L62.5 42 Z" />
        </g>
      );
    case 'none':
      return null;
  }
}

function HeadGear({ o }: { o: Outfit }) {
  switch (o.head) {
    case 'wizard':
      return (
        <g>
          <path d="M33 26 Q50 30 67 26 L54 3 Q50 -1 47 4 Z" fill={o.body} />
          <ellipse
            cx="50"
            cy="26.5"
            rx="20"
            ry="3.6"
            fill={o.body}
            stroke={o.trim}
            strokeWidth="0.8"
          />
          <path
            d="M51 13 l1 2.4 2.4 0.8 -2.4 0.8 -1 2.4 -1 -2.4 -2.4 -0.8 2.4 -0.8 Z"
            fill={o.trim}
          />
        </g>
      );
    case 'hood':
      return (
        <path
          d="M33.5 44 Q31 15 50 15 Q69 15 66.5 44 Q63 25 50 24.5 Q37 25 33.5 44 Z"
          fill={o.hood ?? o.body}
        />
      );
    case 'helmet':
      return (
        <g>
          <path
            d="M35 33 Q35 18 50 18 Q65 18 65 33 Z"
            fill="#9aa5b1"
            stroke="#6b7684"
            strokeWidth="0.8"
          />
          <rect x="48.9" y="30" width="2.2" height="7" fill="#9aa5b1" />
        </g>
      );
    case 'goggles':
      return (
        <g>
          <rect x="35.5" y="25.5" width="29" height="3" rx="1.5" fill="#3b2a1a" />
          <circle cx="44" cy="27" r="3.6" fill="#7fdcff" stroke={o.trim} strokeWidth="1.5" />
          <circle cx="56" cy="27" r="3.6" fill="#7fdcff" stroke={o.trim} strokeWidth="1.5" />
        </g>
      );
    case 'headband':
      return (
        <g fill={o.trim}>
          <rect x="35.5" y="27.5" width="29" height="3" rx="1.2" />
          <path d="M64 29 L71 33 L69 35 L63 31 Z" />
        </g>
      );
    case 'circlet':
      return (
        <g>
          <path d="M37 29 Q50 25 63 29" fill="none" stroke={o.trim} strokeWidth="1.6" />
          <circle cx="50" cy="26.4" r="1.6" fill="#7fdcff" />
        </g>
      );
    default:
      return null;
  }
}

function Face({ look, o }: { look: Look; o: Outfit }) {
  const x = look.extra ?? [];
  const metal = x.includes('metal');
  return (
    <g>
      {x.includes('snout') && (
        <g>
          <ellipse cx="50" cy="43" rx="7.5" ry="5" fill="#fff" opacity="0.22" />
          <circle cx="48" cy="41.5" r="0.8" fill="#3b0d08" />
          <circle cx="52" cy="41.5" r="0.8" fill="#3b0d08" />
        </g>
      )}
      {x.includes('marks') && (
        <g stroke="#5b6672" strokeWidth="1.2" strokeLinecap="round">
          <path d="M40 31 L44 34" />
          <path d="M60 31 L56 34" />
          <path d="M50 24 V29" />
        </g>
      )}
      {metal ? (
        <g>
          <g className="ca-blink">
            <rect x="41.5" y="35.6" width="6" height="2.6" rx="1" fill="#38e8ff" />
            <rect x="52.5" y="35.6" width="6" height="2.6" rx="1" fill="#38e8ff" />
          </g>
          <path d="M46 44 H54" stroke="#4b515a" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M50 22 V29" stroke="#6b717b" strokeWidth="1.2" />
          <circle cx="39" cy="31" r="0.9" fill="#c7ccd4" />
          <circle cx="61" cy="31" r="0.9" fill="#c7ccd4" />
        </g>
      ) : (
        <g>
          <g className="ca-blink">
            <ellipse cx="45" cy="37" rx="1.7" ry="2.3" fill="#2a1d14" />
            <ellipse cx="55" cy="37" rx="1.7" ry="2.3" fill="#2a1d14" />
          </g>
          <circle cx="41.5" cy="41" r="2" fill="#ff7b9c" opacity="0.28" />
          <circle cx="58.5" cy="41" r="2" fill="#ff7b9c" opacity="0.28" />
          {x.includes('nose') && <circle cx="50" cy="40.5" r="2.4" fill="#e3a07d" />}
          <path
            d="M47 43.5 Q50 46 53 43.5"
            fill="none"
            stroke="#5a2e1e"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </g>
      )}
      {x.includes('tusks') && (
        <g fill="#fffbe8">
          <path d="M45.6 45 L46.7 40.8 L47.8 45 Z" />
          <path d="M52.2 45 L53.3 40.8 L54.4 45 Z" />
        </g>
      )}
      {x.includes('beard') && (
        <path d="M37 38 Q38 56 50 58 Q62 56 63 38 Q58 47 50 47 Q42 47 37 38 Z" fill={look.hair} />
      )}
      {o.mask && <rect x="37" y="40.5" width="26" height="6.5" rx="3" fill={o.hood ?? '#222'} />}
    </g>
  );
}

export function CharacterArt({
  speciesId,
  outfitId,
  name,
  bareHead = false,
}: {
  /** Species cards: no helmet/hat/hood, so the species' head shows. */
  bareHead?: boolean;
  /** Species look (unknown/homebrew ids get a look from `name`). */
  speciesId?: string | undefined;
  /** Class or background outfit (unknown/homebrew ids get colours from `name`). */
  outfitId?: string | undefined;
  /** Option name: the label, and the seed for homebrew looks. */
  name: string;
}) {
  const uid = `${useId()}-${speciesId ?? 'x'}-${outfitId ?? 'x'}`.replace(/[^a-zA-Z0-9-]/g, '');
  const look = lookFor(speciesId, name);
  const dressed = outfitFor(outfitId, name);
  const o: Outfit = { ...dressed };
  if (bareHead) {
    delete o.head;
    o.mask = false;
  }
  const hand = o.raise ? RAISED : LOWERED;
  const sleeve = o.bareArms ? look.skin : o.body;
  const x = look.extra ?? [];
  const k = look.scale;
  // Stagger the animations so a grid of cards doesn't move in lockstep.
  const delay = `${-(hashOf(`${speciesId}${outfitId}${name}`) % 30) / 10}s`;
  return (
    <svg
      className="character-art"
      viewBox="0 0 100 100"
      role="img"
      aria-label={`${name}: illustration`}
      style={{ ['--ca-delay' as string]: delay }}
    >
      <defs>
        <radialGradient id={`bg${uid}`} cx="50%" cy="38%" r="75%">
          <stop offset="0" stopColor={o.trim} stopOpacity="0.55" />
          <stop offset="1" stopColor={o.body} />
        </radialGradient>
      </defs>
      <rect width="100" height="100" rx="14" fill={`url(#bg${uid})`} />
      <ellipse cx="50" cy="93" rx={18 * k} ry="3" fill="#000" opacity="0.25" />
      <g transform={`translate(50 93) scale(${k}) translate(-50 -93)`}>
        <g className="ca-bob">
          {/* behind the body */}
          {o.cape && <path d="M40 57 Q29 76 32 91 L68 91 Q71 76 60 57 Z" fill={o.cape} />}
          {o.prop === 'bow' && (
            <g>
              <rect
                x="57"
                y="48"
                width="6"
                height="20"
                rx="2"
                fill="#7a4b22"
                transform="rotate(20 60 58)"
              />
              <path d="M64 44 l2 -4 2 4 Z" fill="#e8edf2" />
            </g>
          )}
          {o.prop === 'pack' && <rect x="56" y="54" width="12" height="16" rx="3" fill="#6b4423" />}
          {x.includes('tail') && (
            <g fill="none" stroke={look.skin} strokeWidth="2.4" strokeLinecap="round">
              <path className="ca-sway" d="M58 80 Q78 86 75 70 Q74 64 79 61" />
            </g>
          )}
          {/* legs + boots */}
          {!o.robe && (
            <g>
              <rect x="43" y="78" width="5.5" height="12" fill="#3b3b4a" />
              <rect x="51.5" y="78" width="5.5" height="12" fill="#3b3b4a" />
            </g>
          )}
          <rect x="41.5" y="88" width="8" height="4" rx="1.5" fill="#2a1d14" />
          <rect x="50.5" y="88" width="8" height="4" rx="1.5" fill="#2a1d14" />
          {/* neck + body */}
          <rect x="47" y="47" width="6" height="9" fill={look.skin} />
          <path
            d={o.robe ? 'M36 90 Q35 58 50 55 Q65 58 64 90 Z' : 'M37 80 Q36 58 50 55 Q64 58 63 80 Z'}
            fill={o.body}
          />
          <path d="M45 56 L50 63 L55 56" fill="none" stroke={o.trim} strokeWidth="1.6" />
          <rect x="37" y="68" width="26" height="3" fill={o.trim} />
          {x.includes('metal') && (
            <g stroke="#c7ccd4" strokeWidth="0.8">
              <circle cx="41" cy="61" r="0.9" fill="#c7ccd4" />
              <circle cx="59" cy="61" r="0.9" fill="#c7ccd4" />
            </g>
          )}
          {/* arms */}
          <line
            x1="39.5"
            y1="59"
            x2="33"
            y2="71"
            stroke={sleeve}
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <line
            x1="60.5"
            y1="59"
            x2={hand[0]}
            y2={hand[1]}
            stroke={sleeve}
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <circle cx="33" cy="72" r={o.prop === 'fists' ? 3.8 : 3} fill={look.skin} />
          <circle cx={hand[0]} cy={hand[1] + 1} r={o.prop === 'fists' ? 3.8 : 3} fill={look.skin} />
          {/* head */}
          <Ears look={look} />
          {x.includes('snout') && (
            <g fill={look.hair}>
              <path d="M38 29 L29 21 L39.5 33 Z" />
              <path d="M62 29 L71 21 L60.5 33 Z" />
            </g>
          )}
          {x.includes('metal') ? (
            <rect
              x="35.5"
              y="22"
              width="29"
              height="28"
              rx="9"
              fill={look.skin}
              stroke="#6b717b"
              strokeWidth="1"
            />
          ) : (
            <circle cx="50" cy="36" r="14.5" fill={look.skin} />
          )}
          <Face look={look} o={o} />
          {o.head !== 'hood' && o.head !== 'helmet' && o.head !== 'wizard' && <Hair look={look} />}
          {o.head === 'wizard' && look.hairStyle === 'long' && <Hair look={look} />}
          <HeadGear o={o} />
          {x.includes('horns') && (
            <g fill="#3b2a2a">
              <path d="M41 25 Q35 14 40 7 Q42 16 45.5 23 Z" />
              <path d="M59 25 Q65 14 60 7 Q58 16 54.5 23 Z" />
            </g>
          )}
          {/* the prop, in front */}
          <PropArt prop={o.prop} o={o} hand={hand} />
        </g>
      </g>
    </svg>
  );
}
