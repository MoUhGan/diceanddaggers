import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertObjectKey, newObjectKey } from './private-asset-store.js';

// AS-12: keys are server-generated and cannot be steered by user input.
describe('object keys (ASSET_STORAGE.md §6)', () => {
  const campaign = randomUUID();

  it('generates opaque campaign-scoped keys with an extension from the verified type', () => {
    const key = newObjectKey(campaign, 'map', 'image/png');
    expect(key).toMatch(
      new RegExp(`^campaigns/${campaign}/map/[0-9a-f-]{36}/[0-9a-f-]{36}\\.png$`),
    );
    expect(newObjectKey(campaign, 'map', 'image/png')).not.toBe(key);
  });

  it('refuses unsupported types and kinds (no SVG/HTML, no "other")', () => {
    expect(() => newObjectKey(campaign, 'map', 'image/svg+xml')).toThrow();
    expect(() => newObjectKey(campaign, 'map', 'text/html')).toThrow();
    // @ts-expect-error -- deliberately invalid kind
    expect(() => newObjectKey(campaign, 'other', 'image/png')).toThrow();
    expect(() => newObjectKey('../../etc', 'map', 'image/png')).toThrow();
  });

  it('rejects any key that is not exactly server-shaped', () => {
    const good = newObjectKey(campaign, 'token', 'image/webp');
    expect(() => assertObjectKey(good)).not.toThrow();
    for (const bad of [
      `${good}/../../secret.png`,
      `campaigns/${campaign}/map/../../x.png`,
      'campaigns/not-a-uuid/map/a/b.png',
      `http://evil/${good}`,
      `${good}.html`,
      '',
    ]) {
      expect(() => assertObjectKey(bad), bad).toThrow();
    }
  });
});
