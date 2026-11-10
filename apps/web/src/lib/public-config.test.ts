import { describe, expect, it } from 'vitest';
import { parsePublicConfig } from './public-config';

describe('public config', () => {
  it('normalizes the game API URL to an origin', () => {
    expect(parsePublicConfig({ gameApiUrl: 'http://localhost:4000/' }).gameApiUrl).toBe(
      'http://localhost:4000',
    );
  });

  it('rejects a malformed URL without echoing it', () => {
    expect(() => parsePublicConfig({ gameApiUrl: 'not a url' })).toThrowError(
      /NEXT_PUBLIC_GAME_API_URL/,
    );
    expect(() => parsePublicConfig({ gameApiUrl: undefined })).toThrow();
  });
});
