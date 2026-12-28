import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const RULES = ['hex', 'rgb', 'blur', 'font-family', 'thin-weight', 'off-scale'] as const;
export type Rule = (typeof RULES)[number];
export type Counts = Partial<Record<Rule, number>>;

const SPACING = /(?:^|;|\{)\s*(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)?\s*:\s*([^;}]+)/g;

/** True when a length is on the 4 px grid. Anything that is not a plain px or rem length is not judged. */
function onScale(value: string): boolean {
  const m = /^(-?\d*\.?\d+)(px|rem)$/.exec(value);
  if (m === null) return true;
  const px = Number(m[1]) * (m[2] === 'rem' ? 16 : 1);
  return px === 0 || Math.abs(px) === 1 || Math.abs(px) === 2 || px % 4 === 0;
}

/** Counts what a stylesheet does that the design rules forbid. `tokens.css` defines the values, so it is not scanned. */
export function scan(css: string): Counts {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const counts: Counts = {};
  const add = (rule: Rule, n: number) => {
    if (n > 0) counts[rule] = (counts[rule] ?? 0) + n;
  };
  add('hex', (text.match(/(?<=[:\s,(])#[0-9a-fA-F]{3,8}(?![-\w])/g) ?? []).length);
  add('rgb', (text.match(/\b(?:rgba?|hsla?)\(/g) ?? []).length);
  add('blur', (text.match(/(?:backdrop-)?filter\s*:[^;}]*blur\(/g) ?? []).length);
  add('font-family', (text.match(/font-family\s*:\s*(?!\s)(?!var\(|inherit|ui-monospace)[^;}]+/g) ?? []).length);
  add('thin-weight', (text.match(/font-weight\s*:\s*(?:[1-3]00)\b/g) ?? []).length);
  let off = 0;
  for (const m of text.matchAll(SPACING)) {
    for (const part of (m[1] ?? '').trim().split(/\s+/)) if (!onScale(part)) off += 1;
  }
  add('off-scale', off);
  return counts;
}

export function cssFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.next') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.css') && name !== 'tokens.css') out.push(path);
    }
  };
  walk(root);
  return out.sort();
}

export function scanAll(root: string): Record<string, Counts> {
  const result: Record<string, Counts> = {};
  for (const file of cssFiles(root)) {
    const counts = scan(readFileSync(file, 'utf8'));
    if (Object.keys(counts).length > 0) result[relative(root, file)] = counts;
  }
  return result;
}
