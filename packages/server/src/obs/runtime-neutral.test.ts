import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file reachable through value imports (type-only imports are erased) from `entry`, with its node: imports. */
function nodeImports(entry: string, seen = new Map<string, string[]>()): Map<string, string[]> {
  if (seen.has(entry)) return seen;
  const code = readFileSync(entry, 'utf8');
  const specs = [...code.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1] as string);
  seen.set(entry, specs.filter((s) => s.startsWith('node:')));
  for (const spec of specs.filter((s) => s.startsWith('.'))) nodeImports(resolve(dirname(entry), spec.replace(/\.js$/, '.ts')), seen);
  return seen;
}

describe('@qmath/server/obs', () => {
  // instrumentation.ts loads it in every runtime; `next dev` also compiles it for edge, where node: imports fail the build.
  it('reaches no node: built-in, so instrumentation compiles for the edge runtime', () => {
    const offenders = [...nodeImports(resolve(SRC, 'obs/index.ts'))].filter(([, mods]) => mods.length > 0).map(([file, mods]) => `${file.slice(SRC.length + 1)}: ${mods.join(', ')}`);
    expect(offenders).toEqual([]);
  });
});
