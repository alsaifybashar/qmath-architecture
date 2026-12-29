import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RULES, scan, scanAll, type Counts } from './check';

const root = fileURLToPath(new URL('..', import.meta.url));
const baselinePath = fileURLToPath(new URL('./check-baseline.json', import.meta.url));

describe('scan', () => {
  it('finds each forbidden thing once', () => {
    expect(scan('a { color: #fff; }')).toEqual({ hex: 1 });
    expect(scan('a { background: rgb(0 0 0 / 50%); }')).toEqual({ rgb: 1 });
    expect(scan('a { backdrop-filter: blur(24px); }')).toEqual({ blur: 1 });
    expect(scan("a { font-family: 'Arial', sans-serif; }")).toEqual({ 'font-family': 1 });
    expect(scan('a { font-weight: 300; }')).toEqual({ 'thin-weight': 1 });
    expect(scan('a { padding: 6px 16px; }')).toEqual({ 'off-scale': 1 });
  });

  it('accepts tokens, the grid and comments', () => {
    const ok = `/* #fff and rgb(0 0 0) in a comment */
      a { color: var(--qm-text); padding: 0.25rem 1rem; margin: 0 auto; gap: var(--qm-space-4); font-family: var(--qm-font-mono); font-weight: 800; border: 1px solid; }`;
    expect(scan(ok)).toEqual({});
  });
});

describe('stylesheets', () => {
  const current = scanAll(root);

  if (process.env.UPDATE_DESIGN_BASELINE === '1') {
    it('writes the baseline', () => {
      writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
    });
    return;
  }

  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Record<string, Counts>;

  it.each(Object.keys(current))('%s has no more violations than the baseline', (file) => {
    for (const rule of RULES) {
      expect(current[file]?.[rule] ?? 0, `${file}: ${rule}. Use a token from design/tokens.css; see design/README.md`).toBeLessThanOrEqual(baseline[file]?.[rule] ?? 0);
    }
  });
});
