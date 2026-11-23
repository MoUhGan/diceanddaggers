// Imports the owner's art (owner request 2026-11-23) into the web app:
// each painting in the source folder → apps/web/public/assets/<kind>/<id>.webp, 512×512, WebP
// for fast loading. The id is found from words in the file name ("Bronze Dragonborn in Burgundy
// Cloak.png" → dragonborn; "Illuminated Clerical Altar Still Life.png" → acolyte). Species
// portraits are painted as circles and get a clean circular edge; background still lifes keep
// their own transparent outline. The large originals are not committed.
//
// Usage: node scripts/art/import-art.mjs species "<folder>"
//        node scripts/art/import-art.mjs background "<folder>"
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const kind = process.argv[2];
const src = process.argv[3];
if (!['species', 'background'].includes(kind) || !src || !fs.existsSync(src)) {
  process.stderr.write('usage: node scripts/art/import-art.mjs species|background "<folder>"');
  process.stderr.write(String.fromCharCode(10));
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
const OUT = path.join(root, 'apps/web/public/assets', kind);
fs.mkdirSync(OUT, { recursive: true });

// id → words that identify its painting (checked in this order).
const IDS =
  kind === 'background'
    ? [
        ['acolyte', ['acolyte', 'clerical', 'cleric', 'altar', 'temple', 'priest']],
        ['criminal', ['criminal', 'rogue', 'thief', 'thieves']],
        ['sage', ['sage', 'wizard', 'arcane', 'scholar', 'library']],
        ['soldier', ['soldier', 'knight', 'war', 'warrior']],
      ]
    : [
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
const say = (line) => process.stdout.write(line + String.fromCharCode(10));
const words = (f) => f.toLowerCase().split(/[^a-z]+/);

const files = fs.readdirSync(src).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
const used = new Set();
let total = 0;
for (const [id, keys] of IDS) {
  const file = files.find((f) => !used.has(f) && keys.some((k) => words(f).includes(k)));
  if (!file) {
    say(`${id}: no painting found — skipped`);
    continue;
  }
  used.add(file);
  const buf = await sharp(path.join(src, file))
    .resize(SIZE, SIZE, {
      fit: kind === 'species' ? 'cover' : 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .composite(kind === 'species' ? [{ input: mask, blend: 'dest-in' }] : [])
    .webp({ quality: 82, alphaQuality: 90, effort: 6 })
    .toBuffer();
  fs.writeFileSync(path.join(OUT, `${id}.webp`), buf);
  total += buf.length;
  say(`${id}.webp ← ${file} (${(buf.length / 1024).toFixed(0)} KB)`);
}
for (const f of files.filter((f) => !used.has(f))) say(`not used: ${f}`);
say(`total ${(total / 1024).toFixed(0)} KB`);
