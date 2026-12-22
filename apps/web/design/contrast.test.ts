import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Lighthouse cannot measure text over blur, so this checks the tokens against the lightest thing that can be behind them.
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

type Rgba = [r: number, g: number, b: number, a: number];

function token(name: string): Rgba {
  const value = new RegExp(`--qm-${name}: ([^;]+);`).exec(css)?.[1] ?? '';
  const hex = /^#(..)(..)(..)$/.exec(value);
  if (hex) return [1, 2, 3].map((i) => parseInt(hex[i] ?? '', 16)).concat(1) as Rgba;
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)$/.exec(value);
  if (!rgb) throw new Error(`--qm-${name} is not a colour: ${value}`);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4]) / 100];
}

const over = ([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];

function luminance([r, g, b]: Rgba): number {
  const [R = 0, G = 0, B = 0] = [r, g, b].map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const glows = ['glow-green', 'glow-teal', 'glow-amber'].map((g) => over(token(g), token('bg')));
const lightestGlow = glows.reduce((a, b) => (luminance(a) > luminance(b) ? a : b));
const glass = over(token('glass-edge'), lightestGlow);
const surfaces = { page: lightestGlow, glass, solid: token('surface') };

describe.each(Object.entries(surfaces))('contrast on %s', (_, surface) => {
  it.each(['text', 'muted', 'accent', 'good', 'bad'])('%s is readable at any size (4.5:1)', (name) => {
    expect(contrast(token(name), surface)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(['dim', 'border', 'focus'])('%s is visible as a large digit or a control edge (3:1)', (name) => {
    expect(contrast(token(name), surface)).toBeGreaterThanOrEqual(3);
  });
});

it.each([
  ['primary-text', 'primary'],
  ['accent-text', 'accent'],
  ['warning-text', 'warning-bg'],
])('%s on %s (4.5:1)', (text, background) => {
  expect(contrast(token(text), token(background))).toBeGreaterThanOrEqual(4.5);
});
