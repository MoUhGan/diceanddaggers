import { describe, expect, it } from 'vitest';
import { spokenText } from './forge-voice.js';

describe('spokenText (what the voice service reads)', () => {
  it('drops the long pauses but keeps the length, so the timings match the screen', () => {
    const text = ['Ah... a new hand.', '', 'Welcome.'].join(String.fromCharCode(10));
    expect(spokenText(text)).toBe('Ah,   a new hand.  Welcome.');
    expect(spokenText(text)).toHaveLength(text.length);
  });
});
