import { describe, expect, it } from 'vitest';
import { isShown, nameOf, onScreen, toRgb, toYcbcr, type Colour } from '../src/widgets/colour.js';
import { describeColour } from '../src/widgets/describe.js';
import { parseWidget } from '../src/widgets/registry.js';

const close = (v: readonly number[], digits = 9) => v.map((n) => expect.closeTo(n, digits));

describe('the two colour models', () => {
  it('have the basis of section 3.3', () => {
    expect(toRgb([1, 0, 0])).toEqual([1, 1, 1]);
    expect(toRgb([0, 1, 0])).toEqual(close([0, -0.34413, 1.772]));
    expect(toRgb([0, 0, 1])).toEqual(close([1.402, -0.71414, 0]));
  });

  it.each<[string, Colour, Colour]>([
    ['red', [255, 0, 0], [76.2, -43, 127.5]],
    ['blue', [0, 0, 255], [29.1, 127.5, -20.7]],
    ['white', [255, 255, 255], [255, 0, 0]],
    ['black', [0, 0, 0], [0, 0, 0]],
  ])('%s, there and back', (_, rgb, ycbcr) => {
    expect(toYcbcr(rgb)).toEqual(ycbcr.map((n) => expect.closeTo(n, 0)));
    expect(toRgb(toYcbcr(rgb))).toEqual(close(rgb));
  });

  it('say when a screen cannot show the colour, and then give the nearest', () => {
    const at = { rgb: toRgb([0, 127.5, 0]), ycbcr: [0, 127.5, 0] as Colour };
    expect(isShown(at.rgb)).toBe(false);
    expect(onScreen(at.rgb)).toBe('rgb(0 0 226)');
    expect(describeColour(['ycbcr'], at, 'sv')).toBe('(Y; Cb; Cr) = (0; 127,5; 0)\nUngefär blått.\nEn skärm kan inte visa den här färgen, så du ser den närmaste.');
    expect(isShown(toRgb(toYcbcr([255, 0, 0])))).toBe(true);
  });

  it.each<[Colour, string]>([[[255, 0, 0], 'red'], [[220, 130, 60], 'orange'], [[255, 255, 0], 'yellow'], [[0, 255, 0], 'green'], [[0, 255, 255], 'turquoise'], [[0, 0, 255], 'blue'], [[255, 0, 255], 'pink'], [[0, 0, 0], 'black'], [[255, 255, 255], 'white'], [[128, 128, 128], 'gray']])('%j looks %s', (rgb, hue) => expect(nameOf(rgb).hue).toBe(hue));

  it('check the fields', () => {
    expect(parseWidget({ type: 'colour', models: ['ycbcr', 'rgb'], at: [100, -20, 30] }).ok).toBe(true);
    for (const bad of [{ at: [10, -1, 0] }, { models: ['ycbcr'], at: [-1, 0, 0] }, { models: ['ycbcr'], at: [0, 128, 0] }, { models: ['rgb', 'rgb'], at: [0, 0, 0] }, { at: [256, 0, 0] }]) expect([bad, parseWidget({ type: 'colour', ...bad }).ok]).toEqual([bad, false]);
  });
});
