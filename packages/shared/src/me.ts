import { z } from 'zod';

/**
 * Own-profile contracts: `GET/PATCH /api/me` (API_CONTRACTS.md §4.3, T1.10).
 *
 * Profiles are display data only — never permissions (AUTH_AND_PERMISSIONS.md §3).
 */

export const DISPLAY_NAME_MAX = 80;

// Control characters (C0/C1), bidirectional overrides/isolates and zero-width
// characters let one name impersonate another or reorder surrounding text
// ("Trojan Source"-style spoofing), so they are never allowed in a display name.
const FORBIDDEN_IN_NAME =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const FORBIDDEN_IN_NAME_ALL = new RegExp(FORBIDDEN_IN_NAME.source, 'gu');

/**
 * Canonical display-name form: Unicode NFC, trimmed, inner whitespace runs collapsed to
 * one space. Counted in code points, matching PostgreSQL `length()` and the
 * `profiles_display_name_length` CHECK (1–80).
 */
export function normalizeDisplayName(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

/**
 * Best-effort safe name for data we do not reject outright (e.g. the name given at
 * sign-up): forbidden characters removed, normalized, cut to 80 code points. May be
 * empty; callers supply a fallback.
 */
export function toSafeDisplayName(raw: string): string {
  // Whitespace (tabs, newlines) becomes a space first; other forbidden chars vanish.
  const cleaned = normalizeDisplayName(
    normalizeDisplayName(raw).replace(FORBIDDEN_IN_NAME_ALL, ''),
  );
  return [...cleaned].slice(0, DISPLAY_NAME_MAX).join('').trim();
}

export const DisplayName = z
  .string()
  .max(DISPLAY_NAME_MAX * 4) // cheap bound before normalizing hostile input
  .transform(normalizeDisplayName)
  .refine((s) => s.length > 0, { message: 'Display name cannot be empty.' })
  .refine((s) => [...s].length <= DISPLAY_NAME_MAX, {
    message: `Display name can be at most ${DISPLAY_NAME_MAX} characters.`,
  })
  .refine((s) => !FORBIDDEN_IN_NAME.test(s), {
    message: 'Display name contains characters that are not allowed.',
  });

/**
 * Presentation preferences, schema version 1 (GAME_RULES.md §2 "player-wide
 * preferences"; UI_UX_SPEC.md reduced motion). They never change game outcomes.
 */
export const PREFERENCES_VERSION = 1 as const;

export const PreferenceValues = z
  .object({
    theme: z.enum(['system', 'light', 'dark']),
    reducedMotion: z.boolean(),
    diceAnimation: z.boolean(),
    mapQuality: z.enum(['low', 'medium', 'high']),
    distanceUnits: z.enum(['feet', 'meters']),
  })
  .strict();
export type PreferenceValues = z.infer<typeof PreferenceValues>;

export const DEFAULT_PREFERENCES: PreferenceValues = {
  theme: 'system',
  reducedMotion: false,
  diceAnimation: true,
  mapQuality: 'medium',
  distanceUnits: 'feet',
};

export const Preferences = PreferenceValues.extend({ version: z.literal(PREFERENCES_VERSION) });
export type Preferences = z.infer<typeof Preferences>;

/**
 * Read stored preferences defensively: keep each known, valid field; anything unknown,
 * malformed or from another version falls back to its default. Never throws, so a bad
 * row can never break the profile page.
 */
export function sanitizePreferences(stored: unknown): Preferences {
  const out: PreferenceValues = { ...DEFAULT_PREFERENCES };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    const src = stored as Record<string, unknown>;
    const shape = PreferenceValues.shape;
    for (const key of Object.keys(shape) as (keyof PreferenceValues)[]) {
      const parsed = shape[key].safeParse(src[key]);
      if (parsed.success) (out as Record<string, unknown>)[key] = parsed.data;
    }
  }
  return { version: PREFERENCES_VERSION, ...out };
}

/** `GET /api/me` → `data`. Own data only; no session, token or credential fields. */
export const Me = z
  .object({
    profileId: z.uuid(),
    displayName: z.string(),
    email: z.string(),
    emailVerified: z.boolean(),
    preferences: Preferences,
    updatedAt: z.string(),
  })
  .strict();
export type Me = z.infer<typeof Me>;

/**
 * `PATCH /api/me` body. Strict allowlist: anything else (profileId, authUserId, email,
 * roles, memberships, version …) is rejected rather than silently ignored.
 * Preferences are a partial merge onto the current values.
 */
export const UpdateMeRequest = z
  .object({
    displayName: DisplayName.optional(),
    preferences: PreferenceValues.partial().strict().optional(),
  })
  .strict()
  .refine((b) => b.displayName !== undefined || b.preferences !== undefined, {
    message: 'Nothing to update.',
  });
export type UpdateMeRequest = z.input<typeof UpdateMeRequest>;
/** The validated, normalized PATCH body. */
export type UpdateMeBody = z.output<typeof UpdateMeRequest>;
