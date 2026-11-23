// Imports the owner's class portrait art (owner request 2026-11-18) into the web app:
// each <class>.png in the source folder → apps/web/public/assets/class-portraits/<class>.webp,
// 512×512 (enough for the 256 px display on 2× screens), cut to a circle with transparent
// corners (the art is painted as a circle on white), WebP for fast loading.
// The large originals stay where they are (not committed).
//
// Usage: node scripts/art/import-class-portraits.mjs "<folder with the PNGs>"
//        node scripts/art/import-class-portraits.mjs --backgrounds "<folder>"
//          (background art: acolyte.png, criminal.png, sage.png, soldier.png →
//           apps/web/public/assets/background-portraits/; then list the ids in OWN_ART in
//           apps/web/src/features/characters/background-portraits/BackgroundPortrait.tsx)
//   e.g. "C:/Users/Morga/Downloads/assesset folder" (one subfolder per class: Wizard/wizard.png)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const backgrounds = process.argv[2] === '--backgrounds';
const src = process.argv[backgrounds ? 3 : 2];
if (!src || !fs.existsSync(src)) {
  process.stderr.write(
    'usage: node scripts/art/import-class-portraits.mjs "<folder with class PNGs>"\n',
  );
  process.exit(2);
}
const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')),
  '../..',
);
const require = createRequire(path.join(root, 'apps/web/package.json'));
const sharp = require(
  require.resolve('sharp', { paths: [path.dirname(require.resolve('next/package.json'))] }),
);
const OUT = path.join(
  root,
  backgrounds
    ? 'apps/web/public/assets/background-portraits'
    : 'apps/web/public/assets/class-portraits',
);
fs.mkdirSync(OUT, { recursive: true });

const CLASSES = backgrounds
  ? ['acolyte', 'criminal', 'sage', 'soldier']
  : [
      'artificer',
      'barbarian',
      'bard',
      'cleric',
      'druid',
      'fighter',
      'monk',
      'paladin',
      'ranger',
      'rogue',
      'sorcerer',
      'warlock',
      'wizard',
    ];
const SIZE = 512;
// Slightly inside the painted circle so no white rim survives.
const mask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE * 0.485}" fill="#fff"/></svg>`,
);

let total = 0;
for (const name of CLASSES) {
  // Either <folder>/<class>.png or <folder>/<Class>/<class>.png (one subfolder per class).
  const sub = fs.readdirSync(src).find((d) => d.toLowerCase() === name);
  const candidates = [
    path.join(src, `${name}.png`),
    ...(sub ? [path.join(src, sub, `${name}.png`)] : []),
  ];
  const file = candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
  if (!fs.existsSync(file)) {
    process.stdout.write(`${name}: no ${name}.png — skipped (the generated portrait is used)\n`);
    continue;
  }
  const buf = await sharp(file)
    .resize(SIZE, SIZE, { fit: 'cover' })
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .webp({ quality: 82, alphaQuality: 90, effort: 6 })
    .toBuffer();
  fs.writeFileSync(path.join(OUT, `${name}.webp`), buf);
  total += buf.length;
  process.stdout.write(`${name}.webp ${(buf.length / 1024).toFixed(0)} KB\n`);
}
process.stdout.write(`total ${(total / 1024).toFixed(0)} KB\n`);
