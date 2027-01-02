import type { Pair } from './compute.js';

const mean = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
const squared = ([a, b]: Pair, [c, d]: Pair) => (a - c) ** 2 + (b - d) ** 2;

/** For each point the number of the center that is nearest, the first one when two are as near. */
export const groupsOf = (points: readonly Pair[], centers: readonly Pair[]) =>
  points.map((p) => centers.reduce((best, c, i) => (squared(p, c) < squared(p, centers[best] ?? c) - 1e-9 ? i : best), 0));

/** The objective of k-means: the mean of the squared distances from each point to its center. */
export const objective = (points: readonly Pair[], centers: readonly Pair[]) => mean(points.map((p) => Math.min(...centers.map((c) => squared(p, c)))));

/** Each center moved to the centroid of its group. One without points stays. */
export function toCentroids(points: readonly Pair[], centers: readonly Pair[]): Pair[] {
  const groups = groupsOf(points, centers);
  return centers.map((c, i) => {
    const own = points.filter((_, j) => groups[j] === i);
    return own.length === 0 ? c : [mean(own.map(([x]) => x)), mean(own.map(([, y]) => y))];
  });
}

/** How far each point lies above the line y = b + mx. */
export const gaps = (points: readonly Pair[], [b, m]: Pair) => points.map(([x, y]) => y - (b + m * x));
export const sumOfSquares = (points: readonly Pair[], line: Pair) => gaps(points, line).reduce((sum, gap) => sum + gap ** 2, 0);

/** b and m of the line with the smallest sum of squares; nothing when all points lie above each other. */
export function bestLine(points: readonly Pair[]): Pair | undefined {
  const [x, y] = [mean(points.map(([x]) => x)), mean(points.map(([, y]) => y))];
  const spread = points.reduce((sum, [at]) => sum + (at - x) ** 2, 0);
  if (spread < 1e-9) return undefined;
  const m = points.reduce((sum, [at, high]) => sum + (at - x) * (high - y), 0) / spread;
  return [y - m * x, m];
}

export const unitAt = (degrees: number): Pair => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
/** Where points land when they are dropped onto the line through the origin at this angle. */
export const onLine = (points: readonly Pair[], degrees: number) => {
  const [a, b] = unitAt(degrees);
  return points.map(([x, y]): Pair => [(x * a + y * b) * a, (x * a + y * b) * b]);
};
/** The variance of points whose mean is the origin: the mean of their squared lengths. */
export const variance = (points: readonly Pair[]) => mean(points.map((p) => squared(p, [0, 0])));

type Terms = { values: readonly number[]; left: readonly (readonly number[])[]; right: readonly (readonly number[])[] };
/** The first `k` terms σuvᵀ of a singular value decomposition added; of a k between two whole numbers, a part of the next term. */
export const addedTerms = ({ values, left, right }: Terms, k: number): number[][] =>
  (left[0] ?? []).map((_, i) => (right[0] ?? []).map((_, j) => values.reduce((sum, s, n) => sum + Math.min(1, Math.max(0, k - n)) * s * (left[n]?.[i] ?? 0) * (right[n]?.[j] ?? 0), 0)));

