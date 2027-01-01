import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Every theme block in tokens.css is checked: a colour that is not here must not be used for text or a control edge.
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

type Rgb = [r: number, g: number, b: number];

// The colour declarations of the block that follows the comment `theme: <name>` in tokens.css, as name → value.
function theme(name: string): Record<string, string> {
  const start = css.indexOf(`/* theme: ${name} */`);
  if (start < 0) throw new Error(`no theme block "${name}"`);
  const open = css.indexOf('{', start);
  const body = css.slice(open + 1, css.indexOf('}', open));
  return Object.fromEntries([...body.matchAll(/--qm-([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1] ?? '', m[2] ?? '']));
}

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

function luminance(hex: string): number {
  const [R = 0, G = 0, B = 0] = rgb(hex).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const themes = ['dark', 'light'] as const;

describe.each(themes)('%s theme', (name) => {
  const t = theme(name);
  const get = (token: string): string => {
    const value = t[token];
    if (value === undefined) throw new Error(`--qm-${token} is missing from the ${name} theme`);
    return value;
  };

  describe.each(['bg', 'surface'])('on %s', (surface) => {
    it.each(['text', 'muted', 'link', 'accent', 'good', 'bad'])('%s is readable at any size (4.5:1)', (token) => {
      expect(contrast(get(token), get(surface))).toBeGreaterThanOrEqual(4.5);
    });
    it.each(['border', 'focus', 'primary'])('%s is visible as a control edge or focus ring (3:1)', (token) => {
      expect(contrast(get(token), get(surface))).toBeGreaterThanOrEqual(3);
    });
  });

  // Behind the glass can be any colour of the island scene, so the two extremes are checked.
  it.each(['#000000', '#ffffff'])('text on glass over %s (4.5:1)', (behind) => {
    const share = Number(/--qm-frost: color-mix\(in srgb, var\(--qm-bg\) (\d+)%, transparent\)/.exec(css)?.[1]) / 100;
    const back = rgb(behind);
    const glass = `#${rgb(get('bg')).map((c, i) => Math.round(c * share + (back[i] ?? 0) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
    expect(contrast(get('text'), glass)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['primary-text', 'primary'],
    ['accent-text', 'accent'],
    ['warning-text', 'warning-bg'],
  ])('%s on %s (4.5:1)', (text, background) => {
    expect(contrast(get(text), get(background))).toBeGreaterThanOrEqual(4.5);
  });
});

it('`system` is the light theme', () => {
  expect(theme('system-light')).toEqual(theme('light'));
});

/** What tokens.css declares for exactly this selector, outside of any media query. */
const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split('}')[0];

it('the empty part of a bar has the edge of a control, which is tested above (3:1)', () => {
  expect(rule('progress')).toMatch(/border: [1-9]\d*px solid var\(--qm-border\);/);
});

it('the active language has a line, not only another weight or colour', () => {
  expect(rule('.qm-site-header nav a[aria-current]')).toMatch(/text-decoration: underline/);
  const page = readFileSync(new URL('../components/shell/language-switch.tsx', import.meta.url), 'utf8');
  expect(page.match(/aria-current=\{locale === '(en|sv)' \?/g)).toHaveLength(2);
});
