// Generates packages/game-engine/src/srd/monsters.ts from the SRD 5.2.1 creature chapters.
//
// Input: reference/srd-5.2.1/monsters.txt, made with
//   pdftotext -f 254 -l 364 SRD_CC_v5.2.1.pdf monsters.txt
// Keeps the table-ready numbers: size/type, AC, HP (+ dice), speed, CR/XP, ability scores
// and the action lines (attacks with to-hit and damage). Weight and lore are left out.
//
// Usage: node scripts/srd/extract-monsters.mjs <monsters.txt> <out.ts>
import fs from 'node:fs';

const [, , input, output] = process.argv;
if (!input || !output) {
  process.stderr.write('usage: node extract-monsters.mjs <monsters.txt> <out.ts>\n');
  process.exit(2);
}

const SIZES = 'Tiny|Small|Medium|Large|Huge|Gargantuan';
const HEADER = new RegExp(
  `^(${SIZES})(?: or (?:${SIZES}))? ([A-Z][A-Za-z]+(?: \\([^)]*\\))?|Swarm of [A-Za-z ]+)(?:, (.+))?$`,
);
const FOOTER = /^\d+ System Reference Document 5\.2\.1$|^System Reference Document 5\.2\.1$|^\d+$/;

const lines = fs
  .readFileSync(input, 'utf8')
  .split(/\r?\n/)
  .map((l) => fixText(l.replace(/\f/g, '')).trim())
  .filter((l) => l !== '' && !FOOTER.test(l));

const heads = [];
for (let i = 1; i < lines.length; i++) {
  const m = HEADER.exec(lines[i]);
  // A real stat block has an AC within the next few lines.
  if (m && lines.slice(i + 1, i + 6).some((l) => /^AC \d+/.test(l))) {
    heads.push({ at: i, size: lines[i].split(/ (?=[A-Z][a-z]+(?: \(|,|$))/)[0], line: lines[i] });
  }
}

const SECTION = /^(Traits|Actions|Bonus Actions|Reactions|Legendary Actions)$/;
const ENTRY = /^[A-Z][A-Za-z'’ ()/-]{1,60}(?: \([^)]*\))?\. /;

const DAMAGE_TYPES = [
  'Acid',
  'Bludgeoning',
  'Cold',
  'Fire',
  'Force',
  'Lightning',
  'Necrotic',
  'Piercing',
  'Poison',
  'Psychic',
  'Radiant',
  'Slashing',
  'Thunder',
];
const monsters = [];
for (let h = 0; h < heads.length; h++) {
  const { at, line } = heads[h];
  const end = h + 1 < heads.length ? heads[h + 1].at - 1 : lines.length;
  const name = lines[at - 1];
  const block = lines.slice(at + 1, end);
  const text = block.join(' ');
  const ac = /\bAC (\d+)/.exec(text);
  const hp = /\bHP (\d+) \(([^)]+)\)/.exec(text);
  const speed = /\bSpeed (.+?)(?= Initiative| HP | AC |$)/.exec(
    block.find((l) => l.includes('Speed ')) ?? '',
  );
  const cr = /\bCR ([\d/]+) \(XP ([\d,]+)/.exec(text);
  if (!ac || !hp || !cr) continue;
  const abilities = {};
  for (const [, ab, score] of text.matchAll(/\b(Str|Dex|Con|Int|Wis|Cha) ?(\d+)\b/g)) {
    const k = ab.toLowerCase();
    if (!(k in abilities)) abilities[k] = Number(score);
  }
  // Action-type sections: entries start with "Name." — wrapped lines join the previous one.
  const sections = {};
  let current = null;
  for (const l of block) {
    if (SECTION.test(l)) {
      current = l;
      sections[current] = [];
      continue;
    }
    if (!current) continue;
    const list = sections[current];
    if (ENTRY.test(l) || list.length === 0) list.push(l);
    else list[list.length - 1] += ` ${l}`;
  }
  const clip = (s) => (s.length > 600 ? `${s.slice(0, 597)}…` : s);
  // Damage resistances / immunities / vulnerabilities from the stat block's top part.
  const firstSection = block.findIndex((l) => SECTION.test(l));
  const head = (firstSection < 0 ? block : block.slice(0, firstSection)).join(' ');
  const damageList = (word) => {
    const m = new RegExp(
      `\\b${word} ([^;]+?)(?= Immunities| Resistances| Vulnerabilities| Senses| Languages| CR |;|$)`,
    ).exec(head);
    if (!m) return [];
    return [...m[1].matchAll(/[A-Z][a-z]+/g)]
      .map((x) => x[0])
      .filter((t) => DAMAGE_TYPES.includes(t));
  };
  const typeAlign = line.replace(new RegExp(`^(${SIZES})(?: or (?:${SIZES}))? `), '');
  const [type, alignment] = typeAlign.split(/, (?=[^,]*$)/);
  monsters.push({
    id: name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
    name,
    size: /^((?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?: or (?:Tiny|Small|Medium|Large|Huge|Gargantuan))?)/.exec(
      line,
    )[1],
    type: type ?? '',
    alignment: alignment ?? '',
    ac: Number(ac[1]),
    hp: Number(hp[1]),
    hitDice: hp[2],
    speed: speed ? speed[1].trim() : '',
    cr: cr[1],
    xp: Number(cr[2].replace(/,/g, '')),
    abilities,
    traits: (sections.Traits ?? []).map(clip),
    actions: (sections.Actions ?? []).map(clip),
    bonusActions: (sections['Bonus Actions'] ?? []).map(clip),
    reactions: (sections.Reactions ?? []).map(clip),
    legendaryActions: (sections['Legendary Actions'] ?? []).map(clip),
    resistances: damageList('Resistances'),
    immunities: damageList('Immunities'),
    vulnerabilities: damageList('Vulnerabilities'),
  });
}

// One entry per name (a few creatures appear twice in the source).
const seen = new Set();
const unique = monsters.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));

// The next creature's title follows the previous creature's last line in the text layer
// ("… possibly causing it to miss. Barbed Devil"): strip a creature name glued to the end.
const allNames = [...new Set(monsters.map((m) => m.name))].sort((x, y) => y.length - x.length);
const unglue = (line) => {
  for (const n of allNames) {
    if (line.endsWith(` ${n}`) && line.length > n.length + 1)
      return line.slice(0, -n.length - 1).trimEnd();
  }
  return line;
};
for (const m of unique) {
  for (const key of ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions']) {
    m[key] = m[key].map(unglue);
  }
}

const header = `/**
 * Creatures from the System Reference Document 5.2.1 (pp. 254–364): table-ready numbers.
 * GENERATED by scripts/srd/extract-monsters.mjs from the official PDF — do not edit by hand.
 *
 * This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by
 * Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is
 * licensed under the Creative Commons Attribution 4.0 International License, available at
 * https://creativecommons.org/licenses/by/4.0/legalcode.
 */

export type MonsterDef = {
  id: string;
  name: string;
  size: string;
  type: string;
  alignment: string;
  ac: number;
  /** Average hit points. */
  hp: number;
  /** e.g. "8d8 + 16" — roll this instead for variety. */
  hitDice: string;
  speed: string;
  /** Challenge rating, e.g. "1/4" or "5". */
  cr: string;
  xp: number;
  abilities: Partial<Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', number>>;
  traits: string[];
  actions: string[];
  bonusActions: string[];
  reactions: string[];
  legendaryActions: string[];
  /** Damage types it takes half / no / double damage from. */
  resistances: string[];
  immunities: string[];
  vulnerabilities: string[];
};

export const MONSTERS: MonsterDef[] = ${JSON.stringify(unique, null, 2)};
`;
fs.writeFileSync(output, header);
process.stdout.write(`${unique.length} creatures\n`);

/** pdftotext turns the PDF's bullets and soft hyphens into U+FFFD: restore them. */
function fixText(s) {
  return s.replace(/(?<=[A-Za-z])�(?=[a-z])/g, '').replace(/�/g, '•');
}
