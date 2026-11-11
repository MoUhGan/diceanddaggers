/**
 * Text hygiene shared by every user-visible name and description.
 */

// Control characters (C0/C1), bidirectional overrides/isolates and zero-width
// characters let one name impersonate another or reorder surrounding text
// ("Trojan Source"-style spoofing), so they are never allowed in a display name.
export const FORBIDDEN_IN_NAME =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
export const FORBIDDEN_IN_NAME_ALL = new RegExp(FORBIDDEN_IN_NAME.source, 'gu');

/** Single-line text: NFC, trimmed, whitespace runs collapsed to one space. */
export function normalizeLine(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

/**
 * Multi-line text: NFC, CRLF/CR to LF, trailing spaces per line removed, at most two
 * consecutive blank lines, trimmed.
 */
export function normalizeMultiline(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/u, ''))
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

/** True if the text has a forbidden character; newlines and tabs are allowed when `multiline`. */
export function hasForbiddenChars(s: string, multiline = false): boolean {
  return FORBIDDEN_IN_NAME.test(multiline ? s.replace(/[\n\t]/g, '') : s);
}

export const codePoints = (s: string): number => [...s].length;
