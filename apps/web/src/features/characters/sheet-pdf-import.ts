import {
  APPEARANCE_MAX,
  BACKSTORY_MAX,
  CHARACTER_LABEL_MAX,
  CHARACTER_NAME_MAX,
  type CharacterFields,
} from '@vtt/shared';

/**
 * Read a FILLABLE character-sheet PDF (form fields) and map its values onto our sheet.
 * Works for the common fillable 5E sheets (e.g. the official fillable sheet and character
 * builder PDF exports), whose field names vary slightly: names are normalized (case,
 * spaces, punctuation ignored) and matched against alias lists. Flattened or scanned PDFs
 * have no form fields, so nothing can be read from them reliably.
 *
 * Nothing here is trusted: the result is shown to the person, and saving goes through the
 * normal character update, which validates every value on the server.
 */

export type ImportedSheet = Partial<CharacterFields>;
export type ImportResult = {
  /** How many form fields the PDF has (0 = not a fillable PDF). */
  fieldCount: number;
  values: ImportedSheet;
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Our field → normalized PDF field names, most specific first. */
const ALIASES = {
  name: ['charactername', 'name', 'charname'],
  classLevel: ['classlevel', 'classandlevel', 'classlvl', 'class'],
  level: ['level', 'characterlevel', 'lvl'],
  species: ['species', 'race', 'speciesrace', 'racespecies', 'ancestry'],
  background: ['background'],
  str: ['str', 'strength', 'strscore', 'strengthscore'],
  dex: ['dex', 'dexterity', 'dexscore', 'dexterityscore'],
  con: ['con', 'constitution', 'conscore', 'constitutionscore'],
  int: ['int', 'intelligence', 'intscore', 'intelligencescore'],
  wis: ['wis', 'wisdom', 'wisscore', 'wisdomscore'],
  cha: ['cha', 'charisma', 'chascore', 'charismascore'],
  ac: ['ac', 'armorclass', 'armourclass'],
  hpMax: ['hpmax', 'maxhp', 'hitpointmaximum', 'maxhitpoints', 'hitpointsmax', 'hpmaximum'],
  hpCurrent: ['hpcurrent', 'currenthp', 'currenthitpoints', 'hitpointscurrent', 'hp'],
  tempHp: ['hptemp', 'temphp', 'temporaryhitpoints', 'temporaryhp'],
  speed: ['speed', 'walkspeed', 'walkingspeed'],
  size: ['size'],
  backstory: ['backstory', 'characterbackstory', 'personalbackstory'],
  appearance: ['appearance', 'characterappearance'],
} as const;

const SIZE_WORDS = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;

/** Pick the first non-empty value among the aliases. */
function pick(fields: Map<string, string>, aliases: readonly string[]): string | null {
  for (const a of aliases) {
    const v = fields.get(a)?.trim();
    if (v) return v;
  }
  return null;
}

const firstInt = (s: string | null): number | null => {
  const m = s ? /-?\d+/.exec(s) : null;
  return m ? Number(m[0]) : null;
};

/**
 * "Fighter 3" → { classLabel: 'Fighter', level: 3 }; "Fighter 3 / Rogue 2" keeps the whole
 * text as the label and adds the levels (5); "Wizard" → just the label.
 */
export function splitClassLevel(text: string): { classLabel: string; level: number | null } {
  const t = text.replace(/\s+/g, ' ').trim();
  const parts = t
    .split(/[/,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const levels = parts.map((p) => firstInt(p)).filter((n): n is number => n !== null);
  if (parts.length === 1) {
    const label = t.replace(/\s*(level|lvl)?\s*\d+\s*$/i, '').trim();
    return { classLabel: label || t, level: levels[0] ?? null };
  }
  return { classLabel: t, level: levels.length ? levels.reduce((a, b) => a + b, 0) : null };
}

/** Map raw form values (name → text) onto our sheet fields. Pure; unit-tested. */
export function mapSheetFields(raw: Record<string, string>): ImportedSheet {
  const fields = new Map<string, string>();
  for (const [k, v] of Object.entries(raw)) {
    const key = norm(k);
    // Keep the first non-empty value for a name (some sheets repeat fields per page).
    if (v.trim() && !fields.get(key)?.trim()) fields.set(key, v);
  }
  const out: ImportedSheet = {};
  const name = pick(fields, ALIASES.name);
  if (name) out.name = name.slice(0, CHARACTER_NAME_MAX);

  const cl = pick(fields, ALIASES.classLevel);
  if (cl) {
    const { classLabel, level } = splitClassLevel(cl);
    out.classLabel = classLabel.slice(0, CHARACTER_LABEL_MAX);
    if (level !== null && level >= 1 && level <= 30) out.level = level;
  }
  const lvl = firstInt(pick(fields, ALIASES.level));
  if (out.level === undefined && lvl !== null && lvl >= 1 && lvl <= 30) out.level = lvl;

  const species = pick(fields, ALIASES.species);
  if (species) out.speciesLabel = species.slice(0, CHARACTER_LABEL_MAX);
  const background = pick(fields, ALIASES.background);
  if (background) out.backgroundLabel = background.slice(0, CHARACTER_LABEL_MAX);

  const scores: Record<string, number> = {};
  for (const a of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
    const n = firstInt(pick(fields, ALIASES[a]));
    if (n !== null && n >= 1 && n <= 30) scores[a] = n;
  }
  if (Object.keys(scores).length > 0) out.abilityScores = scores;

  const ac = firstInt(pick(fields, ALIASES.ac));
  if (ac !== null && ac >= 0 && ac <= 99) out.armorClass = ac;
  const hpMax = firstInt(pick(fields, ALIASES.hpMax));
  if (hpMax !== null && hpMax >= 1 && hpMax <= 9999) out.hpMax = hpMax;
  const hpCur = firstInt(pick(fields, ALIASES.hpCurrent));
  if (hpCur !== null && hpCur >= 0 && hpCur <= 9999) {
    out.hpCurrent = out.hpMax !== undefined ? Math.min(hpCur, out.hpMax) : hpCur;
  }
  const temp = firstInt(pick(fields, ALIASES.tempHp));
  if (temp !== null && temp >= 0 && temp <= 9999) out.tempHp = temp;
  const speed = firstInt(pick(fields, ALIASES.speed));
  if (speed !== null && speed >= 0 && speed <= 500) out.speed = { walk: speed };

  const size = pick(fields, ALIASES.size)?.toLowerCase();
  const sizeWord = SIZE_WORDS.find((s) => size?.startsWith(s) || size === s[0]);
  if (sizeWord) out.size = sizeWord;

  const backstory = pick(fields, ALIASES.backstory);
  if (backstory) out.backstory = backstory.slice(0, BACKSTORY_MAX);
  const appearance = pick(fields, ALIASES.appearance);
  const looks = [
    ['Age', 'age'],
    ['Height', 'height'],
    ['Weight', 'weight'],
    ['Eyes', 'eyes'],
    ['Skin', 'skin'],
    ['Hair', 'hair'],
  ]
    .map(([label, key]) => {
      const v = fields.get(key ?? '')?.trim();
      return v ? `${label}: ${v}` : null;
    })
    .filter(Boolean)
    .join(', ');
  const app = [appearance, looks].filter(Boolean).join('\n');
  if (app) out.appearance = app.slice(0, APPEARANCE_MAX);
  return out;
}

/** Read a PDF file's form fields in the browser (pdf-lib, loaded only when needed). */
export async function readSheetPdf(file: Blob): Promise<ImportResult> {
  const { PDFDocument, PDFTextField, PDFDropdown, PDFOptionList } = await import('pdf-lib');
  const doc = await PDFDocument.load(await file.arrayBuffer(), {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const raw: Record<string, string> = {};
  const formFields = doc.getForm().getFields();
  for (const f of formFields) {
    try {
      if (f instanceof PDFTextField) raw[f.getName()] = f.getText() ?? '';
      else if (f instanceof PDFDropdown || f instanceof PDFOptionList)
        raw[f.getName()] = f.getSelected().join(', ');
    } catch {
      // an odd field: skip it
    }
  }
  return { fieldCount: formFields.length, values: mapSheetFields(raw) };
}
