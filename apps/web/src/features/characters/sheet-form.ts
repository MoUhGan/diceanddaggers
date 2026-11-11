import {
  ABILITIES,
  CharacterFields,
  type CharacterSheet,
  type CharacterFields as Patch,
} from '@vtt/shared';

/**
 * The editor's form model (T2.04/T2.06). Pure functions, unit-tested:
 * - form values are strings (what inputs hold), keyed by field path;
 * - `toPatch` turns changed fields into a validated `CharacterFields` patch;
 * - `rebase` resolves a version conflict field by field without overwriting another
 *   device's edit.
 */

export const FIELD_KEYS = [
  'name',
  'classLabel',
  'speciesLabel',
  'backgroundLabel',
  'level',
  ...ABILITIES.map((a) => `abilityScores.${a}` as const),
  'hpMax',
  'hpCurrent',
  'tempHp',
  'armorClass',
  'speed.walk',
  'size',
  'appearance',
  'backstory',
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export type FormValues = Record<FieldKey, string>;

const NUMBER_KEYS = new Set<FieldKey>([
  'level',
  ...ABILITIES.map((a) => `abilityScores.${a}` as const),
  'hpMax',
  'hpCurrent',
  'tempHp',
  'armorClass',
  'speed.walk',
]);
/** Number fields that cannot be empty. */
const REQUIRED_NUMBERS = new Set<FieldKey>(['hpMax', 'hpCurrent', 'tempHp']);

const str = (v: string | number | null | undefined) =>
  v === null || v === undefined ? '' : String(v);

export function fromSheet(s: CharacterSheet): FormValues {
  const v = {
    name: s.name,
    classLabel: str(s.classLabel),
    speciesLabel: str(s.speciesLabel),
    backgroundLabel: str(s.backgroundLabel),
    level: str(s.level),
    hpMax: str(s.hpMax),
    hpCurrent: str(s.hpCurrent),
    tempHp: str(s.tempHp),
    armorClass: str(s.armorClass),
    'speed.walk': str(s.speed.walk),
    size: str(s.size),
    appearance: s.appearance,
    backstory: s.backstory,
  } as FormValues;
  for (const a of ABILITIES) v[`abilityScores.${a}`] = str(s.abilityScores[a]);
  return v;
}

export type PatchResult =
  { ok: true; patch: Patch } | { ok: false; errors: Partial<Record<FieldKey, string>> };

function value(key: FieldKey, raw: string): unknown {
  if (NUMBER_KEYS.has(key)) {
    const t = raw.trim();
    if (t === '') return REQUIRED_NUMBERS.has(key) ? undefined : null;
    return /^-?\d+$/.test(t) ? Number(t) : Number.NaN;
  }
  if (key === 'size') return raw === '' ? null : raw;
  if (key === 'classLabel' || key === 'speciesLabel' || key === 'backgroundLabel') {
    return raw.trim() === '' ? null : raw;
  }
  return raw;
}

/** Validate the given fields of `values` and build the patch for them. */
export function toPatch(values: FormValues, keys: readonly FieldKey[]): PatchResult {
  const patch: Record<string, unknown> = {};
  const errors: Partial<Record<FieldKey, string>> = {};
  for (const k of keys) {
    const v = value(k, values[k]);
    if (v === undefined) {
      errors[k] = 'Enter a number.';
      continue;
    }
    const [top, sub] = k.split('.') as [string, string | undefined];
    if (sub) patch[top] = { ...(patch[top] as object | undefined), [sub]: v };
    else patch[top] = v;
  }
  const parsed = CharacterFields.safeParse(patch);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const k = issue.path.join('.') as FieldKey;
      if ((FIELD_KEYS as readonly string[]).includes(k)) errors[k] ??= friendly(k, issue.message);
    }
  }
  // Compare only when both hold numbers (an empty box is its own error above).
  const hpMax = values.hpMax.trim() === '' ? Number.NaN : Number(values.hpMax);
  const hpCurrent = values.hpCurrent.trim() === '' ? Number.NaN : Number(values.hpCurrent);
  if (
    (keys.includes('hpCurrent') || keys.includes('hpMax')) &&
    Number.isInteger(hpMax) &&
    Number.isInteger(hpCurrent) &&
    hpCurrent > hpMax
  ) {
    errors.hpCurrent ??= 'Current HP cannot be more than maximum HP.';
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, patch: parsed.success ? parsed.data : {} };
}

function friendly(k: FieldKey, message: string): string {
  if (NUMBER_KEYS.has(k)) {
    if (k.startsWith('abilityScores.')) return 'Use a whole number from 1 to 30.';
    if (k === 'level') return 'Use a level from 1 to 30.';
    if (k === 'armorClass') return 'Use a whole number from 0 to 99.';
    if (k === 'speed.walk') return 'Use a whole number from 0 to 999.';
    if (k === 'hpMax') return 'Use a whole number from 1 to 9999.';
    return 'Use a whole number from 0 to 9999.';
  }
  return message;
}

/**
 * A save was refused because the sheet changed elsewhere. For each field this tab changed:
 * if the other device left it alone, keep ours (to resend); if it changed it too, theirs
 * wins and we report the field. Everything else takes the latest server values.
 */
export function rebase(
  base: FormValues,
  local: FormValues,
  remote: FormValues,
  pending: ReadonlySet<FieldKey>,
): { values: FormValues; resend: FieldKey[]; overwritten: FieldKey[] } {
  const values = { ...remote };
  const resend: FieldKey[] = [];
  const overwritten: FieldKey[] = [];
  for (const k of pending) {
    if (remote[k] === base[k]) {
      values[k] = local[k];
      if (local[k] !== remote[k]) resend.push(k);
    } else if (local[k] !== remote[k]) {
      overwritten.push(k);
    }
  }
  return { values, resend, overwritten };
}
