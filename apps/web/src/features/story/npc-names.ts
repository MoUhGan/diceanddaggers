/** Words that open a name but are not the name itself ("Captain Ada Voss", "Old Jorren"). */
const TITLES = new Set(
  (
    'the old young captain lord lady sir dame king queen prince princess father mother brother ' +
    'sister master mistress doctor professor keeper guard sergeant commander admiral baron ' +
    'baroness count countess duke duchess elder high priest priestess mayor uncle aunt widow'
  ).split(' '),
);
const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The ways the story may name this person: the whole name, and each real name in it ("Mara" for
 * "Mara Vell"). A description used as a name ("The Drowned Captain") counts only as a whole, or
 * every "drowned" and "captain" would be marked.
 */
export function nameForms(name: string): string[] {
  const whole = name.trim();
  if (whole.length < 3) return [];
  if (/^(the|an?)\s/i.test(whole)) return [whole];
  const words = whole
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .filter((w) => w.length > 2 && /^\p{Lu}/u.test(w) && !TITLES.has(w.toLowerCase()));
  return [...new Set([whole, ...words])];
}

/** The text cut into pieces: every second piece (1, 3, …) is a person's name. */
export function splitNames(text: string, names: string[]): string[] {
  const forms = [...new Set(names.flatMap(nameForms))].sort((a, b) => b.length - a.length);
  if (forms.length === 0) return [text];
  return text.split(new RegExp(`(?<!\\p{L})(${forms.map(esc).join('|')})(?!\\p{L})`, 'u'));
}
