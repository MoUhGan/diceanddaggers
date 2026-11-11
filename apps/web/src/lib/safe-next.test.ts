import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safe-next';

describe('post-login redirect sanitizer (open-redirect protection)', () => {
  it('keeps in-app paths', () => {
    expect(safeNextPath('/profile')).toBe('/profile');
    expect(safeNextPath('/campaigns/abc?tab=members')).toBe('/campaigns/abc?tab=members');
  });

  it('falls back for anything that could leave the site', () => {
    for (const bad of [
      null,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      'evil.example/path',
      '/ok\n//evil',
    ]) {
      expect(safeNextPath(bad), String(bad)).toBe('/profile');
    }
  });
});
