import { applyMatrix, determinant, type Matrix, type Pair } from './compute.js';

/** Below this a length is a rounding error of 0, and below `PARALLEL` the sine of an angle is one. */
const ZERO = 1e-12;
const PARALLEL = 1e-9;

export const dot = (u: readonly number[], v: readonly number[]) => u.reduce((sum, n, i) => sum + n * (v[i] ?? 0), 0);
const length = (v: readonly number[]) => Math.hypot(...v);
export const isZero = (v: readonly number[]) => length(v) < ZERO;
const cross = (v: Pair, w: Pair) => v[0] * w[1] - v[1] * w[0];

/** The dimension of the span of two vectors: 0 the origin, 1 a line, 2 the plane. */
export function rank(v: Pair, w: Pair): 0 | 1 | 2 {
  if (isZero(v) && isZero(w)) return 0;
  return isZero(v) || isZero(w) || Math.abs(cross(v, w)) <= PARALLEL * length(v) * length(w) ? 1 : 2;
}

export interface Eigen {
  values: number[];
  lines: Pair[];
  every: boolean;
}

/** The real eigenvalues, largest first, and a unit eigenvector for each; `every` when all vectors are eigenvectors. */
export function eigen([[a, b], [c, d]]: Matrix): Eigen {
  const middle = (a + d) / 2;
  const square = ((a - d) / 2) ** 2 + b * c;
  const rounding = 1e-14 * Math.max(...[a, b, c, d].map(Math.abs)) ** 2;
  if (square < -rounding) return { values: [], lines: [], every: false };
  const root = square <= rounding ? 0 : Math.sqrt(square);
  const values = root === 0 ? [middle] : [middle + root, middle - root];
  if (b === 0 && c === 0 && a === d) return { values, lines: [], every: true };
  const lines = values.map((value): Pair => {
    // An eigenvector is perpendicular to both rows of A - value·I; the longer row says it more exactly.
    const rows: Pair[] = [[a - value, b], [c, d - value]];
    const [p, q] = length(rows[0] ?? []) >= length(rows[1] ?? []) ? (rows[0] ?? [0, 0]) : (rows[1] ?? [0, 0]);
    return [q / Math.hypot(p, q), -p / Math.hypot(p, q)];
  });
  return { values, lines, every: false };
}

/**
 * The singular values, largest first, and the lines of the unit vectors x for which Ax is longest and shortest. Their product is |det A|:
 * the root of the smaller eigenvalue of AᵀA would turn a rounding error of 1e-16 into 1e-8.
 */
export function singularValues(matrix: Matrix): Eigen {
  const [[a, b], [c, d]] = matrix;
  const found = eigen([[a * a + c * c, a * b + c * d], [a * b + c * d, b * b + d * d]]);
  const largest = Math.sqrt(Math.max(0, found.values[0] ?? 0));
  return { ...found, values: found.values.map((_, i) => (i === 0 ? largest : largest === 0 ? 0 : Math.abs(determinant(matrix)) / largest)) };
}

export type EigenState = { image: Pair } & ({ kind: 'zero' } | { kind: 'on'; value: number } | { kind: 'off'; degrees: number });

/** Whether v is an eigenvector: exactly, apart from rounding errors. A v that only `comesClose` to one, as in the power method, never is. */
export function eigenState(matrix: Matrix, v: Pair, comesClose = false): EigenState {
  const image = applyMatrix(matrix, v);
  if (isZero(v)) return { image, kind: 'zero' };
  if (isZero(image)) return { image, kind: 'on', value: 0 };
  if (!comesClose && rank(v, image) === 1) return { image, kind: 'on', value: dot(image, v) / dot(v, v) };
  return { image, kind: 'off', degrees: (Math.atan2(Math.abs(cross(v, image)), dot(v, image)) * 180) / Math.PI };
}

/**
 * The lines that a vector is not on after a step with `matrix` that began outside the eigenvector lines of that matrix, `lines`, and outside `missed`.
 * An invertible matrix takes a vector off a line to one off the image of that line; any other takes every vector to an eigenvector at once.
 */
export function missedAfter(matrix: Matrix, lines: readonly Pair[], missed: readonly Pair[]): Pair[] {
  if (rank([matrix[0][0], matrix[1][0]], [matrix[0][1], matrix[1][1]]) < 2) return [];
  const moved = missed.map((line): Pair => {
    const [x, y] = applyMatrix(matrix, line);
    return [x / Math.hypot(x, y), y / Math.hypot(x, y)];
  });
  return [...lines, ...moved.filter((line) => !lines.some((own) => rank(own, line) === 1))];
}

/** Whether the eigenvector line nearest to v is one that v is known not to lie on. */
export function onlyNears(v: Pair, lines: readonly Pair[], missed: readonly Pair[]): boolean {
  const [nearest] = [...lines].sort((a, b) => Math.abs(cross(a, v)) - Math.abs(cross(b, v)));
  return nearest !== undefined && missed.some((line) => rank(line, nearest) === 1);
}

const round = (n: number, perUnit: number) => Math.round(n * perUnit) / perUnit + 0;
const clamp = (n: number, range: number) => Math.max(-range, Math.min(range, n));

/** A dragged point on tenths, drawn to whole and half numbers. */
export function tidy(point: Pair, range: number): Pair {
  const at = (perUnit: number): Pair => [clamp(round(point[0], perUnit), range), clamp(round(point[1], perUnit), range)];
  return [at(1), at(2)].find((q) => Math.hypot(q[0] - point[0], q[1] - point[1]) < 0.13) ?? at(10);
}

/** Where an arrow key moves a point, or nothing for another key. */
export function keyMove([x, y]: Pair, key: string, far: boolean, range: number): Pair | undefined {
  const step = far ? 1 : 0.1;
  const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[key] ?? [];
  if (dx === undefined || dy === undefined) return undefined;
  const move = (n: number, by: number) => (by === 0 ? n : clamp(round(n + by, 10), range));
  return [move(x, dx), move(y, dy)];
}

/** The point on the nearest line through the origin, with its larger coordinate on tenths, when one is within `reach`. */
export function toLine(point: Pair, lines: readonly Pair[], reach: number, range: number): Pair {
  const [near] = lines
    .map((unit) => ({ unit, t: dot(point, unit), distance: Math.abs(cross(unit, point)) }))
    .filter(({ distance }) => distance <= reach)
    .sort((a, b) => a.distance - b.distance);
  if (!near) return point;
  const { unit: [x, y], t } = near;
  if (Math.abs(x) >= Math.abs(y)) {
    const lead = clamp(round(t * x, 10), range);
    return [lead, (lead * y) / x + 0];
  }
  const lead = clamp(round(t * y, 10), range);
  return [(lead * x) / y + 0, lead];
}

/** The angle from the direction of v to the line, the short way: between -π/2 and π/2. */
const angleTo = (angle: number, [x, y]: Pair) => {
  const turn = Math.atan2(y, x) - angle;
  return turn - Math.PI * Math.round(turn / Math.PI);
};

/** v turned by `angle` radians. It rests for a moment on each line it passes, so that the eye can catch it. */
export function turned(v: Pair, angle: number, lines: readonly Pair[]): Pair {
  const to = Math.atan2(v[1], v[0]) + angle;
  const [gap = Infinity] = lines.map((line) => angleTo(to, line)).sort((a, b) => Math.abs(a) - Math.abs(b));
  const rest = Math.abs(gap) < 0.07 ? gap : 0;
  return [length(v) * Math.cos(to + rest), length(v) * Math.sin(to + rest)];
}

/** One step of the same turn, for reduced motion: 15°, or less when a line comes first. */
export function turnStep(v: Pair, lines: readonly Pair[]): number {
  const from = Math.atan2(v[1], v[0]);
  return Math.min(Math.PI / 12, ...lines.map((line) => angleTo(from, line)).filter((gap) => gap > 1e-6));
}

/** The points of an arc around the origin from the direction of v to that of w, the short way; anticlockwise when they are opposite, and none for a zero vector. */
export function arc(v: Pair, w: Pair, radius: number): Pair[] {
  if (isZero(v) || isZero(w)) return [];
  const isLine = rank(v, w) === 1;
  const turn = isLine ? (dot(v, w) < 0 ? Math.PI : 0) : Math.atan2(cross(v, w), dot(v, w));
  const from = Math.atan2(v[1], v[0]);
  const count = Math.ceil(Math.abs(turn) * 10);
  return count === 0 ? [] : Array.from({ length: count + 1 }, (_, i): Pair => [radius * Math.cos(from + (turn * i) / count), radius * Math.sin(from + (turn * i) / count)]);
}

/** The mark of the angle from v to w: an arc, or a square corner when it is right. */
export function angleMark([a = 0, b = 0]: readonly number[], [c = 0, d = 0]: readonly number[], range: number): Pair[] {
  const [v, w]: [Pair, Pair] = [[a, b], [c, d]];
  const isRight = !isZero(v) && !isZero(w) && Math.abs(dot(v, w)) < 1e-9 * length(v) * length(w);
  if (!isRight) return arc(v, w, range / 5);
  const [p, q] = [v, w].map(([x, y]): Pair => [(x * range) / 9 / length([x, y]), (y * range) / 9 / length([x, y])]) as [Pair, Pair];
  return [p, [p[0] + q[0], p[1] + q[1]], q];
}

export type Segment = readonly [Pair, Pair];

/** The line through `point` along `along`, long enough to cross a picture of ±range. */
export function through(point: Pair, along: Pair, range: number): Segment {
  const reach = (3 * range + length(point)) / length(along);
  return [[point[0] - reach * along[0], point[1] - reach * along[1]], [point[0] + reach * along[0], point[1] + reach * along[1]]];
}

/** The lines along `along` through the multiples of `other` that cross the picture: each one, or each 2nd, 5th, 10th, … so that there are at most 41. */
function family(along: Pair, other: Pair, range: number): Segment[] {
  const normal: Pair = [-along[1] / length(along), along[0] / length(along)];
  const gap = Math.abs(cross(along, other)) / length(along);
  const last = (range * (Math.abs(normal[0]) + Math.abs(normal[1]))) / gap;
  const ten = 10 ** Math.max(0, Math.floor(Math.log10(last / 20)));
  const step = ten * ([1, 2, 5].find((n) => n * ten >= last / 20 - 1e-9) ?? 10);
  const count = Math.floor(last / step + 1e-9);
  return Array.from({ length: 2 * count + 1 }, (_, i) => (i - count) * step * gap).map((far) => through([far * normal[0], far * normal[1]], along, range));
}

/** The grid of whole multiples of v and w over the whole picture; only one line when they are dependent, and nothing for two zero vectors. */
export function lattice(v: Pair, w: Pair, range: number): Segment[] {
  const size = rank(v, w);
  if (size === 0) return [];
  if (size === 1) return [through([0, 0], length(v) >= length(w) ? v : w, range)];
  return [...family(w, v, range), ...family(v, w, range)];
}

/** The orthogonal projection of b onto the span of `onto`, what is left of b, and an orthonormal basis of that span. */
export function project(b: readonly number[], onto: readonly (readonly number[])[]): { basis: number[][]; p: number[]; rest: number[] } {
  const without = (v: readonly number[], basis: number[][]) => basis.reduce<readonly number[]>((left, q) => left.map((n, i) => n - dot(left, q) * (q[i] ?? 0)), v);
  const basis: number[][] = [];
  for (const v of onto) {
    const left = without(v, basis);
    if (length(left) > PARALLEL * length(v)) basis.push(left.map((n) => n / length(left)));
  }
  const tiny = PARALLEL * length(b);
  const clean = (v: readonly number[]) => v.map((n) => (Math.abs(n) <= tiny ? 0 : n));
  const rest = clean(without(b, basis));
  return { basis, rest, p: clean(b.map((n, i) => n - (rest[i] ?? 0))) };
}

/** Where a point in space lands in the picture, in its units: turned about the vertical axis, right-handed, seen from 30° above. */
export function seenFrom([x = 0, y = 0, z = 0]: readonly number[], degrees: number): Pair {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [x * cos - y * sin, z * Math.cos(Math.PI / 6) + (x * sin + y * cos) * Math.sin(Math.PI / 6)];
}

/** An angle to start from at which the plane with this basis is not seen from its edge, and if possible no axis hides another. */
export function openView([q = [], r = []]: readonly (readonly number[])[]): number {
  return [240, 300, 330, 210, 120, 150, 30, 60, 270, 180, 0, 90].find((degrees) => Math.abs(cross(seenFrom(q, degrees), seenFrom(r, degrees))) > 0.35) ?? 240;
}

export const wave = (j: number, k: number, size: number) => Math.cos(((2 * k + 1) * j * Math.PI) / (2 * size));

/** F₀, F₁, …: how much of each cosine cos((2k + 1)jπ/2N) the N values hold (the discrete cosine transform). */
export const cosineParts = (values: readonly number[]) =>
  values.map((_, j) => ((j === 0 ? 1 : 2) / values.length) * values.reduce((sum, value, k) => sum + value * wave(j, k, values.length), 0));

/** The sum of the first `terms` cosines at k, which may lie between two values. */
export const cosineSum = (parts: readonly number[], terms: number, k: number) => parts.slice(0, terms).reduce((sum, part, j) => sum + part * wave(j, k, parts.length), 0);
