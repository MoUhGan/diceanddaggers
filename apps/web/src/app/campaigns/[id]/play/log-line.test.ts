import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LogText } from './log-line';

const html = (text: string, colors: [string, string][]) =>
  renderToStaticMarkup(createElement(LogText, { text, colors: new Map(colors) }));

describe('battle lines in the chat', () => {
  it('colours each name, and the numbers in the colour of the one acting', () => {
    const out = html('Wren hits Goblin A with Longsword for 9 slashing damage.', [
      ['Wren', '#22c55e'],
      ['Goblin A', '#f87171'],
    ]);
    expect(out).toContain('<strong style="color:#22c55e">Wren</strong>');
    expect(out).toContain('<strong style="color:#f87171">Goblin A</strong>');
    expect(out).toContain('<strong class="log-num" style="color:#22c55e">9</strong>');
  });
  it('prefers the longest name (Goblin AB over Goblin A)', () => {
    const out = html('Goblin AB falls!', [
      ['Goblin A', '#111111'],
      ['Goblin AB', '#222222'],
    ]);
    expect(out).toContain('<strong style="color:#222222">Goblin AB</strong>');
  });
});
