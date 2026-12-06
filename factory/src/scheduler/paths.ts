import picomatch from "picomatch";

/**
 * Conservative overlap test between two path patterns (globs). Two tasks whose owned paths
 * overlap must not run at the same time, or their branches would conflict.
 *
 * Patterns are compared segment by segment. False positives only serialize work; false
 * negatives would cause merge conflicts, so anything we cannot decide counts as "overlaps".
 */
export function literalPrefix(pattern: string): string {
  const i = pattern.search(/[*?[{]/);
  return i === -1 ? pattern : pattern.slice(0, i);
}

const META = /[*?[{]/;
const isGlob = (segment: string) => META.test(segment);

/**
 * Two single-segment globs. Disjoint when their literal heads or tails cannot both match, or when
 * each carries a distinct `_token_` and the other does not: migration names are
 * `<timestamp>_<module>_<change>.sql` (README §4.3), so `*_profile_*.sql` and `*_exams_*.sql`
 * never name the same file.
 */
function globSegmentsOverlap(a: string, b: string): boolean {
  if (/[[{]/.test(a) || /[[{]/.test(b)) return true;
  const parts = (s: string) => s.split(/[*?]+/);
  const pa = parts(a), pb = parts(b);
  const headA = pa[0]!, headB = pb[0]!;
  if (!headA.startsWith(headB) && !headB.startsWith(headA)) return false;
  const tailA = pa[pa.length - 1]!, tailB = pb[pb.length - 1]!;
  if (!tailA.endsWith(tailB) && !tailB.endsWith(tailA)) return false;
  const tokens = (p: string[]) => p.slice(1, -1).filter((c) => /^_[^_]+_$/.test(c));
  const ta = tokens(pa), tb = tokens(pb);
  if (ta.length && tb.length && !ta.some((t) => tb.includes(t))) return false;
  return true;
}

function segmentsOverlap(a: string, b: string): boolean {
  if (!isGlob(a) && !isGlob(b)) return a === b;
  if (!isGlob(a)) return picomatch(b, { dot: true })(a);
  if (!isGlob(b)) return picomatch(a, { dot: true })(b);
  return globSegmentsOverlap(a, b);
}

export function patternsOverlap(a: string, b: string): boolean {
  const sa = a.split("/"), sb = b.split("/");
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
    const x = sa[i], y = sb[i];
    // One pattern ended: a literal path is an ancestor directory of the other.
    if (x === undefined || y === undefined) return true;
    if (x === "**" || y === "**") return true;
    if (!segmentsOverlap(x, y)) return false;
  }
  return true;
}

export function pathSetsOverlap(a: string[], b: string[]): boolean {
  return a.some((x) => b.some((y) => patternsOverlap(x, y)));
}
