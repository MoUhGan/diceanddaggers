import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  DisplayName,
  Me,
  normalizeDisplayName,
  sanitizePreferences,
  toSafeDisplayName,
  UpdateMeRequest,
} from './me';

describe('display-name rules (T1.10)', () => {
  it('normalizes: NFC, trimmed, whitespace runs collapsed', () => {
    expect(normalizeDisplayName('  Sir   Reginald\t\nthe  Bold ')).toBe('Sir Reginald the Bold');
    expect(normalizeDisplayName('Cafe\u0301')).toBe('Caf\u00e9'); // NFC
    expect(DisplayName.parse('  Vex  ')).toBe('Vex');
  });

  it('counts code points: 80 emoji pass, 81 fail (matches the DB CHECK)', () => {
    expect(DisplayName.safeParse('🐉'.repeat(80)).success).toBe(true);
    expect(DisplayName.safeParse('🐉'.repeat(81)).success).toBe(false);
    expect(DisplayName.safeParse('a'.repeat(80)).success).toBe(true);
    expect(DisplayName.safeParse('a'.repeat(81)).success).toBe(false);
  });

  it('rejects empty, whitespace-only, control, bidi-override and zero-width names', () => {
    for (const bad of [
      '',
      '   ',
      'a\u0000b',
      'a\u0007',
      'admin\u202egnp.exe',
      'D\u200bM',
      'x\u2066y',
    ]) {
      expect(DisplayName.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('toSafeDisplayName (sign-up) strips instead of rejecting, and always passes DisplayName', () => {
    expect(toSafeDisplayName('Sir\tClumsy\n')).toBe('Sir Clumsy');
    expect(toSafeDisplayName('admin\u202egnp.exe')).toBe('admingnp.exe');
    expect(toSafeDisplayName('D\u200bM')).toBe('DM');
    expect(toSafeDisplayName('\u200b\u202e ')).toBe('');
    for (const raw of ['\u00e9'.repeat(100), 'a '.repeat(60), 'x\u0000y', '\u{1F409}'.repeat(90)]) {
      expect(DisplayName.safeParse(toSafeDisplayName(raw)).success, raw).toBe(true);
    }
  });

  it('rejects non-strings', () => {
    for (const bad of [null, 42, ['DM'], { name: 'DM' }]) {
      expect(DisplayName.safeParse(bad).success).toBe(false);
    }
  });
});

describe('preferences (T1.10)', () => {
  it('sanitizes stored data: keeps valid known fields, defaults the rest, drops unknown', () => {
    expect(sanitizePreferences({})).toEqual({ version: 1, ...DEFAULT_PREFERENCES });
    expect(sanitizePreferences(null)).toEqual({ version: 1, ...DEFAULT_PREFERENCES });
    expect(sanitizePreferences(['x'])).toEqual({ version: 1, ...DEFAULT_PREFERENCES });
    const p = sanitizePreferences({
      theme: 'dark',
      diceAnimation: 'yes', // invalid -> default
      isAdmin: true, // unknown -> dropped
      version: 99,
    });
    expect(p).toEqual({ version: 1, ...DEFAULT_PREFERENCES, theme: 'dark' });
    expect(p).not.toHaveProperty('isAdmin');
  });
});

describe('PATCH /api/me body (T1.10)', () => {
  it('accepts a display name and/or a partial preferences change', () => {
    expect(UpdateMeRequest.parse({ displayName: ' DM ' })).toEqual({ displayName: 'DM' });
    expect(UpdateMeRequest.parse({ preferences: { diceAnimation: false } })).toEqual({
      preferences: { diceAnimation: false },
    });
  });

  it('rejects identity, permission and unknown fields instead of ignoring them', () => {
    for (const body of [
      { profileId: '00000000-0000-4000-8000-000000000000' },
      { displayName: 'x', authUserId: 'u' },
      { displayName: 'x', email: 'a@b.c' },
      { displayName: 'x', role: 'dm' },
      { displayName: 'x', campaignMemberships: [] },
      { preferences: { isAdmin: true } },
      { preferences: { theme: 'neon' } },
      { preferences: { version: 2 } },
      {},
    ]) {
      expect(UpdateMeRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('GET /api/me response (T1.10)', () => {
  it('is strict: a leaked session or credential field fails validation', () => {
    const me = {
      profileId: '9f6d6bb0-bdb7-4dda-99ab-8bc0132eb603',
      displayName: 'DM',
      email: 'dm@example.test',
      emailVerified: true,
      preferences: { version: 1, ...DEFAULT_PREFERENCES },
      updatedAt: '2026-11-11T00:00:00.000Z',
    };
    expect(Me.safeParse(me).success).toBe(true);
    expect(Me.safeParse({ ...me, sessionId: 's' }).success).toBe(false);
    expect(Me.safeParse({ ...me, authUserId: 'u' }).success).toBe(false);
  });
});
