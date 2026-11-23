// Generates the class portrait icons: apps/web/public/assets/class/drawn/<class>.webp (128×128,
// transparent) + placeholder.webp. ORIGINAL artwork drawn as SVG for this project (owner
// request 2026-11-18) — not traced or copied from any published art.
//
// Usage: node scripts/art/class-icons.mjs            (writes the WebP files)
//        node scripts/art/class-icons.mjs --svg      (also writes the SVG sources, for tweaking)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')),
  '../..',
);
const require = createRequire(path.join(root, 'apps/web/package.json'));
const sharp = require(
  require.resolve('sharp', { paths: [path.dirname(require.resolve('next/package.json'))] }),
);
const OUT = path.join(root, 'apps/web/public/assets/class/drawn');
fs.mkdirSync(OUT, { recursive: true });

// ---- shared drawing helpers (viewBox 0 0 128 128; head centred at 64,50) ----------------

const defs = (skin, skinDark, extra = '') => `
<defs>
  <radialGradient id="skin" cx="42%" cy="35%" r="70%">
    <stop offset="0" stop-color="${skin}"/><stop offset="1" stop-color="${skinDark}"/>
  </radialGradient>
  <linearGradient id="shade" x1="0" x2="1"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.28"/></linearGradient>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>
  <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter>
  <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="1.6"/><feOffset dy="1.5" result="b"/>
    <feComponentTransfer><feFuncA type="linear" slope="0.45"/></feComponentTransfer>
    <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  ${extra}
</defs>`;

const lin = (id, a, b, x2 = 0, y2 = 1) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const rad = (id, a, b) =>
  `<radialGradient id="${id}" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`;

const neck = (skinDark) =>
  `<path d="M56 64 L56 80 Q64 86 72 80 L72 64 Z" fill="url(#skin)"/><path d="M56 70 Q64 76 72 70 L72 80 Q64 86 56 80 Z" fill="${skinDark}" opacity="0.45"/>`;

const ears = (skinDark, pointed = false) =>
  pointed
    ? `<path d="M48 50 L36 40 L47 58 Z" fill="url(#skin)"/><path d="M80 50 L92 40 L81 58 Z" fill="url(#skin)"/>`
    : `<ellipse cx="47" cy="53" rx="3.4" ry="5.5" fill="url(#skin)"/><ellipse cx="81" cy="53" rx="3.4" ry="5.5" fill="url(#skin)"/>
       <ellipse cx="47.5" cy="53.5" rx="1.4" ry="2.8" fill="${skinDark}" opacity="0.5"/><ellipse cx="80.5" cy="53.5" rx="1.4" ry="2.8" fill="${skinDark}" opacity="0.5"/>`;

const head = (jaw = 'M47 48 Q47 70 64 74 Q81 70 81 48 Q81 30 64 30 Q47 30 47 48 Z') =>
  `<path d="${jaw}" fill="url(#skin)"/><path d="${jaw}" fill="url(#shade)"/>`;

function eyes({ iris = '#5b3a1e', brow = '#3b2414', mood = 'calm', glow = null }) {
  const browPath = {
    calm: 'M53 46.5 Q57.5 44.5 61.5 46 M66.5 46 Q70.5 44.5 75 46.5',
    fierce: 'M53 44.5 L61.5 48 M66.5 48 L75 44.5',
    sly: 'M53 47 Q57.5 45.5 61.5 47.5 M66.5 46 Q70.5 43.5 75 45',
    kind: 'M53 46 Q57.5 43.5 61.5 45 M66.5 45 Q70.5 43.5 75 46',
  }[mood];
  if (glow) {
    return `<path d="${browPath}" stroke="${brow}" stroke-width="2" stroke-linecap="round" fill="none"/>
      <ellipse cx="57.5" cy="52" rx="4.5" ry="2.6" fill="${glow}" filter="url(#glow)"/>
      <ellipse cx="70.5" cy="52" rx="4.5" ry="2.6" fill="${glow}" filter="url(#glow)"/>
      <ellipse cx="57.5" cy="52" rx="3.2" ry="1.6" fill="#fff"/><ellipse cx="70.5" cy="52" rx="3.2" ry="1.6" fill="#fff"/>`;
  }
  const one = (cx) => `<ellipse cx="${cx}" cy="52" rx="3.5" ry="2.3" fill="#fbf7f0"/>
      <circle cx="${cx + 0.3}" cy="52" r="1.9" fill="${iris}"/><circle cx="${cx + 0.3}" cy="52" r="0.95" fill="#140c06"/>
      <circle cx="${cx + 0.9}" cy="51.3" r="0.55" fill="#fff"/>
      <path d="M${cx - 3.7} 51.4 Q${cx} 48.9 ${cx + 3.7} 51.4" stroke="#2a1a10" stroke-width="0.9" fill="none"/>`;
  return `${one(57.5)}${one(70.5)}<path d="${browPath}" stroke="${brow}" stroke-width="2" stroke-linecap="round" fill="none"/>`;
}

const nose = (skinDark) =>
  `<path d="M64 52 Q62 59 63 61.5 Q65 62.5 67 61" stroke="${skinDark}" stroke-width="1.1" fill="none" stroke-linecap="round"/>`;

function mouth(kind = 'neutral') {
  const d = {
    neutral: 'M59.5 66 Q64 67.5 68.5 66',
    smile: 'M58.5 65 Q64 70 69.5 65',
    grim: 'M59 67 L69 66.5',
    shout: 'M59 65 Q64 72 69 65 Q64 67 59 65 Z',
  }[kind];
  return kind === 'shout'
    ? `<path d="${d}" fill="#5a1a14"/>`
    : `<path d="${d}" stroke="#7a3a2a" stroke-width="1.3" fill="none" stroke-linecap="round"/>`;
}

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">${body}</svg>`;

// ---- the 13 classes ----------------------------------------------------------------------

const ICONS = {
  barbarian: () => {
    const skin = '#e2a77a',
      dark = '#a8653c';
    return svg(`${defs(skin, dark, lin('steel', '#e9eef3', '#7d8894', 1, 0) + lin('fur', '#8a6440', '#4d3420') + lin('hair', '#a8461f', '#5c2410') + lin('haft', '#7a4b22', '#3f2410', 1, 0))}
    <g filter="url(#drop)">
      <!-- great axe behind the shoulder -->
      <path d="M96 12 L102 14 L80 122 L74 120 Z" fill="url(#haft)"/>
      <path d="M92 10 Q118 4 124 30 Q112 26 102 34 Q100 22 92 10 Z" fill="url(#steel)" stroke="#4b5560" stroke-width="1"/>
      <path d="M94 12 Q80 18 82 34 Q90 28 100 30 Z" fill="url(#steel)" stroke="#4b5560" stroke-width="1"/>
      <!-- bare muscular shoulders + fur mantle -->
      <path d="M12 128 C12 100 34 86 64 84 C94 86 116 100 116 128 Z" fill="url(#skin)"/>
      <path d="M40 104 Q50 98 58 106 M70 106 Q78 98 88 104" stroke="${dark}" stroke-width="2" fill="none" opacity="0.6"/>
      <path d="M8 104 Q20 82 44 84 Q40 96 30 102 Q24 112 10 116 Z M120 104 Q108 82 84 84 Q88 96 98 102 Q104 112 118 116 Z" fill="url(#fur)"/>
      <path d="M14 100 l6 -4 M22 92 l6 -3 M106 96 l6 4 M98 90 l6 3" stroke="#2e1e12" stroke-width="1.4"/>
      <rect x="40" y="110" width="48" height="6" rx="2" fill="#5a3a20"/>
      ${neck(dark)}${ears(dark)}${head('M46 48 Q46 72 64 76 Q82 72 82 48 Q82 30 64 30 Q46 30 46 48 Z')}
      <!-- wild hair + braided beard -->
      <path d="M44 52 Q38 24 64 20 Q92 22 84 54 Q82 38 74 34 Q68 40 58 34 Q50 38 44 52 Z" fill="url(#hair)"/>
      <path d="M40 46 Q34 60 42 70 M88 46 Q94 60 86 70" stroke="#7a3214" stroke-width="5" stroke-linecap="round" fill="none"/>
      <path d="M50 64 Q52 86 64 92 Q76 86 78 64 Q72 72 64 72 Q56 72 50 64 Z" fill="url(#hair)"/>
      <rect x="61" y="88" width="6" height="8" rx="2" fill="#c9a46b"/>
      ${eyes({ iris: '#3d6b8a', brow: '#5c2410', mood: 'fierce' })}${nose(dark)}${mouth('shout')}
      <path d="M50 56 L56 60 M78 56 L72 60" stroke="#2e6db0" stroke-width="2.2" stroke-linecap="round"/>
    </g>`);
  },

  bard: () => {
    const skin = '#f0c6a0',
      dark = '#b97f58';
    return svg(`${defs(skin, dark, lin('doublet', '#9b4fc4', '#55206e') + lin('wood', '#d49a55', '#8a5424') + lin('hat', '#c4314a', '#6e1424') + lin('hair', '#7a4a24', '#3e2210'))}
    <g filter="url(#drop)">
      <path d="M14 128 C16 102 36 88 64 86 C92 88 112 102 114 128 Z" fill="url(#doublet)"/>
      <path d="M50 86 L64 106 L78 86" fill="#f4ead2" stroke="#e0b84c" stroke-width="1.5"/>
      <path d="M24 112 Q44 106 64 112 Q84 106 104 112" stroke="#e0b84c" stroke-width="2" fill="none"/>
      <!-- lute across the chest -->
      <path d="M96 66 L58 112" stroke="#6b3a14" stroke-width="5" stroke-linecap="round"/>
      <path d="M95 63 L104 56 L106 60 L98 67 Z" fill="#5a3010"/>
      <ellipse cx="48" cy="114" rx="20" ry="15" fill="url(#wood)" stroke="#6b3a14" stroke-width="1.5" transform="rotate(-38 48 114)"/>
      <circle cx="50" cy="112" r="4.5" fill="#3b2010"/>
      <path d="M58 108 L94 66 M60 110 L96 68" stroke="#f4ead2" stroke-width="0.5"/>
      ${neck(dark)}${ears(dark)}${head()}
      <path d="M45 54 Q42 34 56 30 Q72 26 82 40 Q84 48 83 56 Q80 44 70 40 Q58 40 50 46 Q46 50 45 54 Z" fill="url(#hair)"/>
      <path d="M44 50 Q38 62 46 68 M84 50 Q90 62 82 68" stroke="url(#hair)" stroke-width="6" stroke-linecap="round" fill="none"/>
      <!-- feathered cap -->
      <path d="M40 40 Q46 20 70 22 Q88 24 90 38 Q66 30 40 40 Z" fill="url(#hat)"/>
      <path d="M38 40 Q64 32 92 38" stroke="#e0b84c" stroke-width="2" fill="none"/>
      <path d="M84 30 Q104 6 116 10 Q104 18 88 34 Z" fill="#f4ead2"/><path d="M86 31 Q102 14 114 11" stroke="#c9b37a" stroke-width="0.8" fill="none"/>
      ${eyes({ iris: '#2f7a4a', brow: '#3e2210', mood: 'sly' })}${nose(dark)}${mouth('smile')}
      <path d="M58 70 Q64 72 70 70" stroke="#3e2210" stroke-width="1.6" fill="none"/>
      <text x="16" y="38" font-size="14" fill="#f2d16b" opacity="0.9">♪</text><text x="22" y="22" font-size="10" fill="#f2d16b" opacity="0.7">♫</text>
    </g>`);
  },

  cleric: () => {
    const skin = '#d9a47c',
      dark = '#9c6440';
    return svg(`${defs(skin, dark, lin('plate', '#f4f6f8', '#9aa6b2') + lin('gold', '#ffe58a', '#b8860b') + lin('tabard', '#ffffff', '#d8d2c0') + lin('hair', '#2a1c14', '#120a06'))}
    <g filter="url(#drop)">
      <!-- radiant halo -->
      <circle cx="64" cy="48" r="38" fill="#ffe27a" opacity="0.35" filter="url(#glow)"/>
      <g stroke="#ffd54a" stroke-width="2" opacity="0.75">${Array.from({ length: 16 }, (_, i) => `<path d="M64 48 L${64 + 46 * Math.cos((i * Math.PI) / 8)} ${48 + 46 * Math.sin((i * Math.PI) / 8)}" transform="" />`).join('')}</g>
      <circle cx="64" cy="48" r="30" fill="none" stroke="#ffd54a" stroke-width="2.5"/>
      <path d="M12 128 C14 100 34 86 64 84 C94 86 114 100 116 128 Z" fill="url(#plate)"/>
      <path d="M12 106 Q22 86 46 86 Q42 100 30 108 Z M116 106 Q106 86 82 86 Q86 100 98 108 Z" fill="url(#gold)"/>
      <path d="M44 92 L84 92 L80 128 L48 128 Z" fill="url(#tabard)"/>
      <circle cx="64" cy="108" r="9" fill="url(#gold)"/>
      <g stroke="url(#gold)" stroke-width="2">${Array.from({ length: 8 }, (_, i) => `<path d="M${64 + 10 * Math.cos((i * Math.PI) / 4)} ${108 + 10 * Math.sin((i * Math.PI) / 4)} L${64 + 15 * Math.cos((i * Math.PI) / 4)} ${108 + 15 * Math.sin((i * Math.PI) / 4)}"/>`).join('')}</g>
      ${neck(dark)}${ears(dark)}${head()}
      <path d="M46 50 Q44 30 64 28 Q84 30 82 50 Q80 38 64 36 Q48 38 46 50 Z" fill="url(#hair)"/>
      <path d="M48 38 Q64 32 80 38" stroke="url(#gold)" stroke-width="2.4" fill="none"/>
      <path d="M64 31 L66.5 35 L64 39 L61.5 35 Z" fill="#7fdcff" stroke="#b8860b" stroke-width="0.8"/>
      ${eyes({ iris: '#6b4a2a', brow: '#120a06', mood: 'kind' })}${nose(dark)}${mouth('neutral')}
    </g>`);
  },

  druid: () => {
    const skin = '#e8c09a',
      dark = '#a97a52';
    return svg(`${defs(skin, dark, lin('cloak', '#4f8f3a', '#1f4a1c') + lin('wood', '#8a5a2b', '#4a2c12', 1, 0) + lin('hair', '#c9a46b', '#7a5a33'))}
    <g filter="url(#drop)">
      <!-- staff with glowing seed -->
      <path d="M100 18 Q104 60 98 126" stroke="url(#wood)" stroke-width="6" fill="none" stroke-linecap="round"/>
      <path d="M100 18 Q92 8 96 2 M100 18 Q110 10 108 2" stroke="#6b4423" stroke-width="3" fill="none" stroke-linecap="round"/>
      <circle cx="101" cy="14" r="9" fill="#9cf06b" opacity="0.6" filter="url(#glow)"/><circle cx="101" cy="14" r="4" fill="#d9ffb0"/>
      <path d="M12 128 C14 98 34 84 64 82 C94 84 114 98 116 128 Z" fill="url(#cloak)"/>
      <path d="M40 90 Q52 100 64 98 Q76 100 88 90 L84 128 L44 128 Z" fill="#6b4a2a"/>
      ${[
        [22, 104, -30],
        [34, 96, 20],
        [92, 96, -20],
        [106, 106, 30],
        [52, 92, 40],
        [76, 92, -40],
      ]
        .map(
          ([x, y, r]) =>
            `<ellipse cx="${x}" cy="${y}" rx="7" ry="3.4" fill="#7cc36b" transform="rotate(${r} ${x} ${y})"/>`,
        )
        .join('')}
      ${neck(dark)}${ears(dark, true)}${head()}
      <path d="M44 66 Q40 36 64 30 Q88 36 84 66 Q82 46 72 40 Q62 42 54 40 Q46 46 44 66 Z" fill="url(#hair)"/>
      <!-- antler-and-leaf crown -->
      <path d="M50 34 Q44 22 36 18 M44 26 Q38 26 34 28 M78 34 Q84 22 92 18 M84 26 Q90 26 94 28" stroke="#8a5a2b" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      ${[
        [52, 32, -20],
        [60, 29, -5],
        [68, 29, 5],
        [76, 32, 20],
      ]
        .map(
          ([x, y, r]) =>
            `<ellipse cx="${x}" cy="${y}" rx="4.5" ry="2.4" fill="#5ea84f" transform="rotate(${r} ${x} ${y})"/>`,
        )
        .join('')}
      ${eyes({ iris: '#3f8a3a', brow: '#7a5a33', mood: 'calm' })}${nose(dark)}${mouth('neutral')}
      <path d="M53 58 Q55 60 53 62 M75 58 Q73 60 75 62" stroke="#3f8a3a" stroke-width="1.4" fill="none"/>
    </g>`);
  },

  fighter: () => {
    const skin = '#e6b48c',
      dark = '#a8704a';
    return svg(`${defs(skin, dark, lin('plate', '#eef2f6', '#6d7a88') + lin('helm', '#dfe5ec', '#5d6876') + lin('shield', '#3a6ea5', '#1d3c63') + lin('steel', '#ffffff', '#9aa6b2', 1, 0))}
    <g filter="url(#drop)">
      <!-- sword hilt over the shoulder -->
      <path d="M88 4 L94 6 L84 70 L78 68 Z" fill="url(#steel)"/>
      <rect x="76" y="62" width="20" height="5" rx="2" fill="#b8860b" transform="rotate(10 86 64)"/>
      <path d="M12 128 C14 100 34 86 64 84 C94 86 114 100 116 128 Z" fill="url(#plate)"/>
      <path d="M10 108 Q14 84 46 84 Q44 100 30 110 Z M118 108 Q114 84 82 84 Q84 100 98 110 Z" fill="url(#helm)" stroke="#4b5560" stroke-width="1"/>
      <path d="M36 98 L92 98" stroke="#4b5560" stroke-width="1.2"/><path d="M40 110 L88 110" stroke="#4b5560" stroke-width="1.2"/>
      <!-- round shield -->
      <circle cx="30" cy="112" r="22" fill="url(#shield)" stroke="#c9d2dc" stroke-width="3"/>
      <path d="M30 94 L30 130 M12 112 L48 112" stroke="#c9d2dc" stroke-width="3"/>
      <circle cx="30" cy="112" r="5" fill="#e0b84c"/>
      ${neck(dark)}${head()}
      <!-- open-faced helmet with cheek guards -->
      <path d="M42 54 Q40 24 64 22 Q88 24 86 54 L82 54 Q82 34 64 34 Q46 34 46 54 Z" fill="url(#helm)" stroke="#4b5560" stroke-width="1"/>
      <path d="M42 50 L46 50 L48 70 L43 66 Z M86 50 L82 50 L80 70 L85 66 Z" fill="url(#helm)" stroke="#4b5560" stroke-width="1"/>
      <path d="M64 22 L64 36" stroke="#4b5560" stroke-width="2"/>
      <path d="M58 20 Q64 10 70 20" fill="#a3242b"/>
      ${eyes({ iris: '#4a6a8a', brow: '#4a2c18', mood: 'fierce' })}${nose(dark)}${mouth('grim')}
      <path d="M56 61 L54 66" stroke="${dark}" stroke-width="1" opacity="0.7"/>
    </g>`);
  },

  monk: () => {
    const skin = '#c98e62',
      dark = '#8c5634';
    return svg(`${defs(skin, dark, lin('robe', '#f2a541', '#b45a10') + lin('sash', '#7a2f0f', '#4a1806'))}
    <g filter="url(#drop)">
      <circle cx="26" cy="96" r="12" fill="#7fdcff" opacity="0.55" filter="url(#glow)"/>
      <circle cx="102" cy="96" r="12" fill="#7fdcff" opacity="0.55" filter="url(#glow)"/>
      <path d="M12 128 C14 100 34 86 64 84 C94 86 114 100 116 128 Z" fill="url(#robe)"/>
      <path d="M46 86 L74 128 M82 86 L60 116" stroke="#8a4310" stroke-width="4"/>
      <rect x="30" y="114" width="68" height="8" rx="3" fill="url(#sash)"/>
      <!-- prayer beads -->
      ${Array.from({ length: 13 }, (_, i) => {
        const a = Math.PI * (0.15 + (0.7 * i) / 12);
        return `<circle cx="${64 - 22 * Math.cos(a)}" cy="${88 + 16 * Math.sin(a)}" r="2.3" fill="#5a3010"/>`;
      }).join('')}
      <!-- raised fists wrapped -->
      <ellipse cx="26" cy="96" rx="8" ry="9" fill="url(#skin)"/><path d="M19 94 H33 M19 99 H33" stroke="#f4ead2" stroke-width="2.2"/>
      <ellipse cx="102" cy="96" rx="8" ry="9" fill="url(#skin)"/><path d="M95 94 H109 M95 99 H109" stroke="#f4ead2" stroke-width="2.2"/>
      ${neck(dark)}${ears(dark)}${head()}
      <!-- shaved head with top knot -->
      <path d="M48 44 Q50 30 64 29 Q78 30 80 44 Q72 36 64 36 Q56 36 48 44 Z" fill="#2a1c14" opacity="0.35"/>
      <ellipse cx="64" cy="24" rx="6" ry="5" fill="#1e140c"/><rect x="61" y="27" width="6" height="4" fill="#a3242b"/>
      <circle cx="64" cy="42" r="1.8" fill="#a3242b"/>
      ${eyes({ iris: '#3b2410', brow: '#1e140c', mood: 'calm' })}${nose(dark)}${mouth('neutral')}
    </g>`);
  },

  paladin: () => {
    const skin = '#ecc39c',
      dark = '#b0805a';
    return svg(`${defs(skin, dark, lin('plate', '#ffffff', '#c9b37a') + lin('gold', '#ffe58a', '#b8860b') + lin('cape', '#2f5aa8', '#16305e') + lin('blade', '#ffffff', '#b9c6d4', 1, 0) + lin('hair', '#f0d58a', '#b08a3a'))}
    <g filter="url(#drop)">
      <path d="M8 128 Q10 88 40 82 L88 82 Q118 88 120 128 Z" fill="url(#cape)"/>
      <path d="M16 128 C18 102 36 88 64 86 C92 88 110 102 112 128 Z" fill="url(#plate)"/>
      <path d="M14 110 Q16 86 48 86 Q46 102 32 112 Z M114 110 Q112 86 80 86 Q82 102 96 112 Z" fill="url(#gold)" stroke="#8a6410" stroke-width="1"/>
      <path d="M64 92 L64 124 M54 104 L74 104" stroke="url(#gold)" stroke-width="4"/>
      <!-- radiant longsword held upright -->
      <ellipse cx="104" cy="62" rx="10" ry="46" fill="#fff3b0" opacity="0.55" filter="url(#glow)"/>
      <path d="M101 14 L107 14 L107 104 L104 110 L101 104 Z" fill="url(#blade)"/>
      <rect x="94" y="102" width="20" height="5" rx="2" fill="url(#gold)"/>
      <rect x="101.5" y="107" width="5" height="14" fill="#6b3a14"/><circle cx="104" cy="123" r="3.2" fill="url(#gold)"/>
      ${neck(dark)}${ears(dark)}${head()}
      <path d="M45 56 Q40 30 64 26 Q88 30 83 56 Q80 40 70 36 Q60 40 50 40 Q46 46 45 56 Z" fill="url(#hair)"/>
      <path d="M44 52 Q42 64 46 72 M84 52 Q86 64 82 72" stroke="url(#hair)" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M48 36 Q64 28 80 36" stroke="url(#gold)" stroke-width="3" fill="none"/>
      ${eyes({ iris: '#3a6ea5', brow: '#8a6a2a', mood: 'calm' })}${nose(dark)}${mouth('neutral')}
    </g>`);
  },

  ranger: () => {
    const skin = '#dcae86',
      dark = '#9c6c48';
    return svg(`${defs(skin, dark, lin('hood', '#4b6b35', '#22361a') + lin('leather', '#8a5a2b', '#4a2c12') + lin('bow', '#a06a30', '#5a3410', 1, 0))}
    <g filter="url(#drop)">
      <!-- quiver feathers over the shoulder -->
      <rect x="84" y="20" width="12" height="44" rx="4" fill="url(#leather)" transform="rotate(25 90 42)"/>
      ${[
        [96, 14],
        [101, 17],
        [106, 21],
      ]
        .map(
          ([x, y]) =>
            `<path d="M${x} ${y} l3 -8 l3 8 Z" fill="#e8e0d0"/><path d="M${x + 1} ${y + 2} l2 -6" stroke="#a3242b" stroke-width="1.2"/>`,
        )
        .join('')}
      <path d="M12 128 C14 100 34 86 64 84 C94 86 114 100 116 128 Z" fill="url(#hood)"/>
      <path d="M40 92 L88 92 L84 128 L44 128 Z" fill="url(#leather)"/>
      <path d="M44 92 L84 124" stroke="#2e1e12" stroke-width="3"/>
      <!-- longbow in front -->
      <path d="M18 54 Q-4 98 22 128" stroke="url(#bow)" stroke-width="4.5" fill="none" stroke-linecap="round"/>
      <path d="M18 54 L22 128" stroke="#e6e0d0" stroke-width="0.9"/>
      ${neck(dark)}${head()}
      <!-- deep hood -->
      <path d="M38 76 Q30 18 64 16 Q98 18 90 76 Q86 58 84 48 Q80 30 64 30 Q48 30 44 48 Q42 58 38 76 Z" fill="url(#hood)"/>
      <path d="M44 48 Q48 32 64 31 Q80 32 84 48" stroke="#16240f" stroke-width="2" fill="none"/>
      <path d="M44 42 Q54 40 58 46 Q50 44 44 46 Z" fill="#5a3a1e"/>
      ${eyes({ iris: '#5a7a3a', brow: '#3e2a14', mood: 'fierce' })}${nose(dark)}${mouth('grim')}
      <path d="M50 64 Q64 82 78 64 L78 72 Q64 86 50 72 Z" fill="#3a5a2a" opacity="0.9"/>
    </g>`);
  },

  rogue: () => {
    const skin = '#d7a985',
      dark = '#8e6040';
    return svg(`${defs(skin, dark, lin('hood', '#33354d', '#121320') + lin('leather', '#2b2d42', '#14151f') + lin('blade', '#ffffff', '#8d99a6', 1, 0))}
    <g filter="url(#drop)">
      <path d="M10 128 C12 98 34 84 64 82 C94 84 116 98 118 128 Z" fill="url(#leather)"/>
      <path d="M30 100 L98 124 M30 124 L98 100" stroke="#3d3f57" stroke-width="5"/>
      <circle cx="64" cy="112" r="4" fill="#9a9aa5"/>
      <!-- crossed daggers -->
      <g transform="rotate(-35 34 92)"><path d="M31 56 L37 56 L36 90 L34 94 L32 90 Z" fill="url(#blade)"/><rect x="27" y="90" width="14" height="4" rx="1.5" fill="#6c757d"/><rect x="32" y="94" width="4" height="10" fill="#3b2a1a"/></g>
      <g transform="rotate(35 94 92)"><path d="M91 56 L97 56 L96 90 L94 94 L92 90 Z" fill="url(#blade)"/><rect x="87" y="90" width="14" height="4" rx="1.5" fill="#6c757d"/><rect x="92" y="94" width="4" height="10" fill="#3b2a1a"/></g>
      ${neck(dark)}${head()}
      <path d="M36 80 Q26 14 64 12 Q102 14 92 80 Q88 56 84 46 Q80 28 64 28 Q48 28 44 46 Q40 56 36 80 Z" fill="url(#hood)"/>
      <!-- shadow over the brow -->
      <path d="M44 46 Q48 30 64 30 Q80 30 84 46 Q72 44 64 48 Q56 44 44 46 Z" fill="#000" opacity="0.45"/>
      ${eyes({ iris: '#a8b8c8', brow: '#121320', mood: 'sly' })}
      <!-- face mask -->
      <path d="M45 56 Q64 54 83 56 Q82 72 64 78 Q46 72 45 56 Z" fill="#1d1e2c"/>
      <path d="M50 60 Q64 58 78 60" stroke="#33354d" stroke-width="1" fill="none"/>
    </g>`);
  },

  sorcerer: () => {
    const skin = '#f2cfae',
      dark = '#b8866a';
    return svg(`${defs(skin, dark, lin('robe', '#c0303e', '#5e0f1a') + lin('gold', '#ffd27a', '#b06a10') + rad('fire', '#fff2a8', '#ff5a1a') + lin('hair', '#ff8a3a', '#a3241a'))}
    <g filter="url(#drop)">
      <!-- raw magical energy swirling -->
      <path d="M20 70 Q4 40 30 18 Q22 40 34 52" stroke="#ff7a1a" stroke-width="3" fill="none" opacity="0.8" filter="url(#soft)"/>
      <path d="M108 70 Q124 40 98 18 Q106 40 94 52" stroke="#b05aff" stroke-width="3" fill="none" opacity="0.8" filter="url(#soft)"/>
      <circle cx="22" cy="100" r="14" fill="#ff7a1a" opacity="0.6" filter="url(#glow)"/><circle cx="22" cy="100" r="7" fill="url(#fire)"/>
      <circle cx="106" cy="100" r="14" fill="#b05aff" opacity="0.6" filter="url(#glow)"/><circle cx="106" cy="100" r="7" fill="#e6c8ff"/>
      ${[
        [30, 30],
        [100, 28],
        [16, 60],
        [112, 62],
        [40, 12],
        [88, 12],
      ]
        .map(
          ([x, y], i) =>
            `<circle cx="${x}" cy="${y}" r="${1.4 + (i % 2)}" fill="${i % 2 ? '#e6c8ff' : '#ffd27a'}"/>`,
        )
        .join('')}
      <path d="M14 128 C16 100 36 86 64 84 C92 86 112 100 114 128 Z" fill="url(#robe)"/>
      <path d="M36 88 Q64 102 92 88 L88 96 Q64 108 40 96 Z" fill="url(#gold)"/>
      <path d="M64 100 L64 128" stroke="url(#gold)" stroke-width="2.5"/>
      ${neck(dark)}${ears(dark)}${head()}
      <!-- hair lifted by the magic -->
      <path d="M44 56 Q36 30 46 18 Q50 26 54 22 Q58 10 66 16 Q72 8 78 18 Q86 14 84 28 Q92 34 84 56 Q82 40 72 36 Q62 40 52 38 Q46 44 44 56 Z" fill="url(#hair)"/>
      ${eyes({ iris: '#ff8a1a', brow: '#a3241a', mood: 'fierce' })}${nose(dark)}${mouth('smile')}
      <path d="M52 44 Q50 50 54 52 M76 44 Q78 50 74 52" stroke="#ff8a1a" stroke-width="0.9" fill="none" opacity="0.8"/>
    </g>`);
  },

  warlock: () => {
    const skin = '#b8a8b8',
      dark = '#6e5a70';
    return svg(`${defs(skin, dark, lin('cloak', '#3a1e5c', '#0f0618') + lin('trim', '#7cfc9a', '#2a9a50'))}
    <g filter="url(#drop)">
      <!-- eldritch runes -->
      ${[
        [18, 40, 'ᚦ'],
        [108, 36, 'ᛉ'],
        [12, 76, 'ᛟ'],
        [114, 74, 'ᚱ'],
      ]
        .map(
          ([x, y, r]) =>
            `<text x="${x}" y="${y}" font-size="13" fill="#7cfc9a" opacity="0.85" filter="url(#soft)">${r}</text><text x="${x}" y="${y}" font-size="13" fill="#d8ffe4">${r}</text>`,
        )
        .join('')}
      <path d="M8 128 C10 94 34 80 64 78 C94 80 118 94 120 128 Z" fill="url(#cloak)"/>
      <path d="M48 86 L64 128 L80 86" fill="none" stroke="url(#trim)" stroke-width="2"/>
      <!-- pact amulet -->
      <circle cx="64" cy="100" r="7" fill="#1a0b2e" stroke="url(#trim)" stroke-width="2"/>
      <circle cx="64" cy="100" r="9" fill="#7cfc9a" opacity="0.4" filter="url(#glow)"/>
      <path d="M58 94 Q54 86 58 82 M70 94 Q74 86 70 82" stroke="#c9b37a" stroke-width="1.8" fill="none"/>
      ${neck(dark)}${head()}
      <!-- deep hood, face in shadow -->
      <path d="M34 84 Q22 8 64 6 Q106 8 94 84 Q90 58 86 46 Q80 26 64 26 Q48 26 42 46 Q38 58 34 84 Z" fill="url(#cloak)"/>
      <path d="M42 46 Q48 26 64 26 Q80 26 86 46 Q86 70 64 80 Q42 70 42 46 Z" fill="#000" opacity="0.55"/>
      ${eyes({ brow: '#000', mood: 'fierce', glow: '#7cfc9a' })}
      <path d="M58 68 Q64 70 70 68" stroke="#000" stroke-width="1.2" fill="none" opacity="0.7"/>
    </g>`);
  },

  wizard: () => {
    const skin = '#efc8a4',
      dark = '#b08460';
    return svg(`${defs(skin, dark, lin('robe', '#3a5fa8', '#16264e') + lin('hat', '#3a5fa8', '#121e40') + lin('wood', '#8a5a2b', '#4a2c12', 1, 0) + lin('beard', '#ffffff', '#c9ccd4') + lin('book', '#8a2a2a', '#4a1010'))}
    <g filter="url(#drop)">
      <!-- staff with arcane crystal -->
      <path d="M108 30 L102 126" stroke="url(#wood)" stroke-width="5.5" stroke-linecap="round"/>
      <circle cx="108" cy="20" r="13" fill="#7fdcff" opacity="0.55" filter="url(#glow)"/>
      <path d="M108 8 L114 20 L108 32 L102 20 Z" fill="#9be7ff" stroke="#e8f8ff" stroke-width="1"/>
      <path d="M100 30 Q108 24 116 30" stroke="#6b4423" stroke-width="2.5" fill="none"/>
      <path d="M12 128 C14 100 34 86 64 84 C94 86 114 100 116 128 Z" fill="url(#robe)"/>
      ${[
        [28, 108],
        [96, 112],
        [40, 122],
        [84, 98],
      ]
        .map(
          ([x, y]) =>
            `<path d="M${x} ${y - 3} l1 2 2 1 -2 1 -1 2 -1 -2 -2 -1 2 -1 Z" fill="#f2d16b"/>`,
        )
        .join('')}
      <!-- spellbook held to the chest -->
      <rect x="22" y="94" width="26" height="32" rx="2" fill="url(#book)" transform="rotate(-12 35 110)"/>
      <rect x="25" y="97" width="20" height="26" rx="1" fill="none" stroke="#e0b84c" stroke-width="1.2" transform="rotate(-12 35 110)"/>
      <circle cx="35" cy="110" r="4" fill="none" stroke="#e0b84c" stroke-width="1.2"/>
      ${neck(dark)}${ears(dark)}${head()}
      <!-- long white beard -->
      <path d="M46 56 Q44 96 64 106 Q84 96 82 56 Q78 70 64 72 Q50 70 46 56 Z" fill="url(#beard)"/>
      <path d="M54 66 Q64 62 74 66 Q70 70 64 68 Q58 70 54 66 Z" fill="#e8ebf0"/>
      <!-- pointed hat -->
      <path d="M36 44 Q64 50 92 44 L72 4 Q66 -2 62 6 Z" fill="url(#hat)"/>
      <ellipse cx="64" cy="44" rx="34" ry="6.5" fill="url(#hat)" stroke="#f2d16b" stroke-width="1.2"/>
      <path d="M46 40 Q64 44 82 40" stroke="#f2d16b" stroke-width="3" fill="none"/>
      <path d="M68 22 l1.6 3.6 3.6 1.2 -3.6 1.2 -1.6 3.6 -1.6 -3.6 -3.6 -1.2 3.6 -1.2 Z" fill="#f2d16b"/>
      ${eyes({ iris: '#3a6ea5', brow: '#e8ebf0', mood: 'kind' })}${nose(dark)}
    </g>`);
  },

  artificer: () => {
    const skin = '#e3b48e',
      dark = '#a8744e';
    return svg(`${defs(skin, dark, lin('apron', '#8a5a2b', '#4a2c12') + lin('brass', '#ffd98a', '#9a6a1a') + lin('shirt', '#2f6f7a', '#16383e') + lin('steel', '#e9eef3', '#6d7a88', 1, 0) + lin('hair', '#2a1c14', '#0e0804'))}
    <g filter="url(#drop)">
      <!-- spinning gears behind -->
      ${[
        [22, 30, 12],
        [106, 34, 9],
      ]
        .map(
          ([x, y, r]) =>
            `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="url(#brass)" stroke-width="${r / 2.4}" stroke-dasharray="${r / 3} ${r / 4}"/><circle cx="${x}" cy="${y}" r="${r / 2.6}" fill="url(#brass)"/>`,
        )
        .join('')}
      <path d="M12 128 C14 100 34 86 64 84 C94 86 114 100 116 128 Z" fill="url(#shirt)"/>
      <path d="M40 90 L88 90 L86 128 L42 128 Z" fill="url(#apron)"/>
      <path d="M40 90 L30 84 M88 90 L98 84" stroke="#4a2c12" stroke-width="3"/>
      <rect x="54" y="104" width="20" height="12" rx="2" fill="#3b2410"/>
      <!-- brass pauldron + arcane core -->
      <path d="M86 86 Q110 84 116 108 Q104 104 92 108 Z" fill="url(#brass)" stroke="#6a4a10" stroke-width="1"/>
      <circle cx="102" cy="98" r="4" fill="#7fdcff"/><circle cx="102" cy="98" r="8" fill="#7fdcff" opacity="0.5" filter="url(#glow)"/>
      <!-- wrench in a mechanical gauntlet -->
      <path d="M20 124 L40 90" stroke="url(#steel)" stroke-width="6" stroke-linecap="round"/>
      <path d="M36 88 Q36 80 44 80 Q48 84 44 88 Q48 92 44 96 Q36 96 36 88 Z" fill="url(#steel)" stroke="#4b5560" stroke-width="1"/>
      <rect x="12" y="112" width="16" height="16" rx="4" fill="url(#brass)" stroke="#6a4a10" stroke-width="1"/>
      ${neck(dark)}${ears(dark)}${head()}
      <path d="M45 54 Q42 30 64 28 Q86 30 83 54 Q80 40 70 38 Q58 42 50 40 Q46 46 45 54 Z" fill="url(#hair)"/>
      <path d="M58 30 Q66 20 74 30" fill="url(#hair)"/>
      <!-- goggles pushed up on the forehead -->
      <path d="M44 40 Q64 34 84 40" stroke="#3b2410" stroke-width="4" fill="none"/>
      <circle cx="56" cy="38" r="6" fill="#7fdcff" stroke="url(#brass)" stroke-width="2.6"/>
      <circle cx="72" cy="38" r="6" fill="#7fdcff" stroke="url(#brass)" stroke-width="2.6"/>
      <circle cx="54.5" cy="36.5" r="1.6" fill="#fff" opacity="0.8"/><circle cx="70.5" cy="36.5" r="1.6" fill="#fff" opacity="0.8"/>
      ${eyes({ iris: '#2f6f7a', brow: '#0e0804', mood: 'kind' })}${nose(dark)}${mouth('smile')}
      <path d="M74 60 Q76 62 74 64" stroke="#4a3a2a" stroke-width="1" fill="none" opacity="0.6"/>
    </g>`);
  },
};

// Default for missing/homebrew classes: a hooded adventurer silhouette with a question mark.
const PLACEHOLDER = () =>
  svg(`${defs('#9aa5b1', '#5d6876', lin('cloak', '#6b7684', '#2e3540'))}
  <g filter="url(#drop)">
    <path d="M12 128 C14 98 34 84 64 82 C94 84 114 98 116 128 Z" fill="url(#cloak)"/>
    <path d="M34 86 Q22 10 64 8 Q106 10 94 86 Q88 62 86 48 Q80 28 64 28 Q48 28 42 48 Q40 62 34 86 Z" fill="url(#cloak)"/>
    <path d="M42 48 Q48 28 64 28 Q80 28 86 48 Q86 72 64 82 Q42 72 42 48 Z" fill="#1d222a"/>
    <text x="64" y="68" text-anchor="middle" font-size="30" font-weight="700" font-family="Georgia, serif" fill="#c9d2dc">?</text>
  </g>`);

const wantSvg = process.argv.includes('--svg');
const all = { ...ICONS, placeholder: PLACEHOLDER };
let total = 0;
for (const [name, make] of Object.entries(all)) {
  const src = make();
  if (wantSvg) fs.writeFileSync(path.join(OUT, `${name}.svg`), src);
  // Render at 4× and downscale for smooth anti-aliasing; keep the alpha channel.
  const buf = await sharp(Buffer.from(src), { density: 288 })
    .resize(128, 128)
    .webp({ quality: 86, alphaQuality: 90, effort: 6 })
    .toBuffer();
  fs.writeFileSync(path.join(OUT, `${name}.webp`), buf);
  total += buf.length;
  process.stdout.write(`${name}.webp ${(buf.length / 1024).toFixed(1)} KB\n`);
}
process.stdout.write(`total ${(total / 1024).toFixed(1)} KB\n`);
