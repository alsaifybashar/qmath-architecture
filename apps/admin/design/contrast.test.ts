import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Every theme block in tokens.css is checked: a colour that is not here must not be used for text, a control edge or a bar.
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function theme(name: string): Record<string, string> {
  const start = css.indexOf(`/* theme: ${name} */`);
  if (start < 0) throw new Error(`no theme block "${name}"`);
  const open = css.indexOf('{', start);
  const body = css.slice(open + 1, css.indexOf('}', open));
  return Object.fromEntries([...body.matchAll(/--qa-([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1] ?? '', m[2] ?? '']));
}

function luminance(hex: string): number {
  const [R = 0, G = 0, B = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe.each(['light', 'dark'])('%s theme', (name) => {
  const t = theme(name);
  const get = (token: string): string => {
    const value = t[token];
    if (value === undefined) throw new Error(`--qa-${token} is missing from the ${name} theme`);
    return value;
  };

  describe.each(['bg', 'surface', 'sunken'])('on %s', (ground) => {
    it.each(['text', 'muted', 'link'])('%s is readable (4.5:1)', (token) => {
      expect(contrast(get(token), get(ground))).toBeGreaterThanOrEqual(4.5);
    });
  });

  it.each(['bg', 'surface'])('good and bad text is readable on %s (4.5:1)', (ground) => {
    for (const token of ['good', 'bad']) expect(contrast(get(token), get(ground))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['good', 'good-bg'],
    ['bad', 'bad-bg'],
    ['warn', 'warn-bg'],
    ['info', 'info-bg'],
    ['primary-text', 'primary'],
  ])('%s is readable on %s (4.5:1)', (fg, bg) => {
    expect(contrast(get(fg), get(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['bg', 'surface'])('control edge and focus ring are visible on %s (3:1)', (ground) => {
    for (const token of ['border', 'focus', 'primary']) expect(contrast(get(token), get(ground))).toBeGreaterThanOrEqual(3);
  });

  it.each(['live', 'active', 'failed', 'approved', 'review', 'draft'])('bar segment %s is visible on the surface (3:1)', (state) => {
    expect(contrast(get(`bar-${state}`), get('surface'))).toBeGreaterThanOrEqual(3);
  });
});
