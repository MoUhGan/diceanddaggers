import { describe, expect, it } from 'vitest';
import { seenAgo } from './campaign-presence';

describe('seenAgo (owner request 2026-12-18)', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it('says when someone was last on a campaign page', () => {
    expect(seenAgo(null, now)).toBe('Not seen yet');
    expect(seenAgo(ago(30_000), now)).toBe('Seen just now');
    expect(seenAgo(ago(5 * 60_000), now)).toBe('Seen 5 minutes ago');
    expect(seenAgo(ago(60 * 60_000), now)).toBe('Seen 1 hour ago');
    expect(seenAgo(ago(5 * 3_600_000), now)).toBe('Seen 5 hours ago');
    expect(seenAgo(ago(26 * 3_600_000), now)).toBe('Seen yesterday');
    expect(seenAgo(ago(3 * 86_400_000), now)).toBe('Seen 3 days ago');
    expect(seenAgo(ago(45 * 86_400_000), now)).toMatch(/^Seen \d/);
  });
});
