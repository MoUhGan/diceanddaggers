import { MONSTERS, type MonsterDef } from './monsters';

/**
 * Find SRD creatures by the names people (and the AI) write in encounters, e.g.
 * "4 Bandits, 1 Bandit Captain" or "2 wolves and a Goblin Boss". Unknown names stay as
 * plain text; nothing is guessed beyond simple plurals.
 */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const BY_NAME = new Map(MONSTERS.map((m) => [norm(m.name), m]));

/** Singular forms to try for a plural word ("wolves" → "wolf", "bandits" → "bandit"). */
function singulars(word: string): string[] {
  const out = [word];
  if (word.endsWith('ves')) out.push(`${word.slice(0, -3)}f`, `${word.slice(0, -3)}fe`);
  if (word.endsWith('ies')) out.push(`${word.slice(0, -3)}y`);
  if (word.endsWith('es')) out.push(word.slice(0, -2));
  if (word.endsWith('s')) out.push(word.slice(0, -1));
  if (word === 'men') out.push('man');
  return out;
}

export function findMonster(name: string): MonsterDef | null {
  const n = norm(name);
  if (!n) return null;
  const exact = BY_NAME.get(n);
  if (exact) return exact;
  // Try singularizing the last word, then every word.
  const words = n.split(' ');
  const last = words[words.length - 1] ?? '';
  for (const s of singulars(last)) {
    const hit = BY_NAME.get([...words.slice(0, -1), s].join(' '));
    if (hit) return hit;
  }
  const all = words.map((w) => singulars(w).at(-1) ?? w).join(' ');
  return BY_NAME.get(all) ?? null;
}

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export type EncounterMonster = { label: string; count: number; monster: MonsterDef | null };

/** Split an encounter's monster text into counted entries, each matched to an SRD creature. */
export function parseMonsterList(text: string): EncounterMonster[] {
  return text
    .split(/,|;|\band\b|\+/i)
    .map((part) => part.replace(/\(.*?\)/g, '').trim())
    .filter(Boolean)
    .map((part) => {
      // "4 Bandits", "4x Bandit", or a number word followed by a SPACE ("two wolves") — so
      // names that merely start with "a"/"an" (Aboleth, Animated Armor) are left alone.
      const digits = /^(\d+)\s*(?:x\s+)?(.+)$/i.exec(part);
      const words = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(.+)$/i.exec(part);
      const count = digits
        ? Number(digits[1]) || 1
        : words
          ? (WORD_NUMBERS[(words[1] ?? '').toLowerCase()] ?? 1)
          : 1;
      const label = (digits?.[2] ?? words?.[2] ?? part).trim();
      return { label, count: Math.min(count, 50), monster: findMonster(label) };
    });
}
