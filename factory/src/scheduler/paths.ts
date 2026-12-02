/**
 * Conservative overlap test between two path patterns (globs). Two tasks whose owned paths
 * overlap must not run at the same time, or their branches would conflict.
 *
 * We compare the literal prefix before the first glob metacharacter: if one prefix is a
 * path-prefix of the other, the patterns may match a common file. False positives only
 * serialize work; false negatives would cause merge conflicts, so we err on "overlaps".
 */
export function literalPrefix(pattern: string): string {
  const i = pattern.search(/[*?[{]/);
  return i === -1 ? pattern : pattern.slice(0, i);
}

export function patternsOverlap(a: string, b: string): boolean {
  const pa = literalPrefix(a);
  const pb = literalPrefix(b);
  const aGlob = pa !== a;
  const bGlob = pb !== b;
  if (!aGlob && !bGlob) return a === b;
  if (!aGlob) return a.startsWith(pb) || (pb.startsWith(a + "/"));
  if (!bGlob) return b.startsWith(pa) || (pa.startsWith(b + "/"));
  return pa.startsWith(pb) || pb.startsWith(pa);
}

export function pathSetsOverlap(a: string[], b: string[]): boolean {
  return a.some((x) => b.some((y) => patternsOverlap(x, y)));
}
