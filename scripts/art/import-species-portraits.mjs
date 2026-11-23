// Imports the owner's species portrait art (owner request 2026-11-23) into the web app:
// each painting in the source folder → apps/web/public/assets/species/<species>.webp, 512×512,
// cut to a circle with transparent corners, WebP for fast loading. The species is found from
// the file name ("Bronze Dragonborn in Burgundy Cloak.png" → dragonborn); the large originals
// stay where they are (not committed).
//
// Usage: node scripts/art/import-species-portraits.mjs "<folder with the PNGs>"
//   e.g. node scripts/art/import-species-portraits.mjs Species_Images
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  process.stderr.write('usage: node scripts/art/import-species-portraits.mjs "<folder>"\n');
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
const OUT = path.join(root, 'apps/web/public/assets/species');
fs.mkdirSync(OUT, { recursive: true });

// Species id → words that identify its painting (checked in this order).
const SPECIES = [
  ['dragonborn', ['dragonborn']],
  ['dwarf', ['dwarf']],
  ['elf', ['elf', 'elven']],
  ['gnome', ['gnome']],
  ['goliath', ['goliath']],
  ['halfling', ['halfling']],
  ['orc', ['orc']],
  ['tiefling', ['tiefling']],
  ['forged', ['forged']],
  ['human', ['human', 'adventurer']],
];
const SIZE = 512;
const mask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE * 0.485}" fill="#fff"/></svg>`,
);

const files = fs.readdirSync(src).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
const used = new Set();
let total = 0;
for (const [id, words] of SPECIES) {
  const file = files.find(
    (f) =>
      !used.has(f) &&
      words.some((w) =>
        f
          .toLowerCase()
          .split(/[^a-z]+/)
          .includes(w.toLowerCase()),
      ),
  );
  if (!file) {
    process.stdout.write(`${id}: no painting found — skipped (the drawn figure is used)\n`);
    continue;
  }
  used.add(file);
  const buf = await sharp(path.join(src, file))
    .resize(SIZE, SIZE, { fit: 'cover' })
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .webp({ quality: 82, alphaQuality: 90, effort: 6 })
    .toBuffer();
  fs.writeFileSync(path.join(OUT, `${id}.webp`), buf);
  total += buf.length;
  process.stdout.write(`${id}.webp ← ${file} (${(buf.length / 1024).toFixed(0)} KB)\n`);
}
for (const f of files.filter((f) => !used.has(f))) {
  process.stdout.write(`not used: ${f}\n`);
}
process.stdout.write(`total ${(total / 1024).toFixed(0)} KB\n`);
