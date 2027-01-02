import { applyMatrix, determinant, type Matrix, type Pair } from './compute.js';

/** The sizes of the eigenvalues, larger first, and the angle of a complex pair. */
function sizes(matrix: Matrix): { sizes: [number, number]; values?: [number, number]; turn: number } {
  const [[a, b], [c, d]] = matrix;
  const middle = (a + d) / 2;
  const square = ((a - d) / 2) ** 2 + b * c;
  const rounding = 1e-14 * Math.max(...[a, b, c, d].map(Math.abs)) ** 2;
  if (square < -rounding) {
    const size = Math.sqrt(determinant(matrix));
    return { sizes: [size, size], turn: Math.atan2(Math.sqrt(-square), middle) };
  }
  const root = Math.sqrt(Math.max(0, square <= rounding ? 0 : square));
  const values: [number, number] = [middle + root, middle - root];
  const [one, other] = values.map(Math.abs) as [number, number];
  return { sizes: [Math.max(one, other), Math.min(one, other)], values, turn: 0 };
}

/** Whether an eigenvalue is 0, apart from what rounding makes of it beside the larger one. */
const isNone = (small: number, large: number) => small <= 1e-9 * large;

export type Kind = 'repellor' | 'saddle' | 'attractor' | 'spiralRepellor' | 'center' | 'spiralAttractor' | 'other';

/** Which of the six types a system of two variables is; `other` when a real eigenvalue is 0 or has size 1. */
export function kindOf(matrix: Matrix): Kind {
  const { sizes: [large, small], values } = sizes(matrix);
  const against = (size: number) => (Math.abs(size - 1) < 1e-9 ? 0 : Math.sign(size - 1));
  const [far, near] = [against(large), against(small)];
  if (!values) return far > 0 ? 'spiralRepellor' : far < 0 ? 'spiralAttractor' : 'center';
  if (far === 0 || near === 0 || isNone(small, large)) return 'other';
  return near > 0 ? 'repellor' : far < 0 ? 'attractor' : 'saddle';
}

/**
 * A^t for any time t, so that a point can move along the curve that its steps lie on. By Cayley and Hamilton it is pI + qA, where p + qλ = λ^t
 * for each eigenvalue λ. There is no such curve when an eigenvalue is 0 or negative.
 */
function power(matrix: Matrix, t: number): Matrix | undefined {
  const { sizes: [size], values, turn } = sizes(matrix);
  const of = (q: number, p: number): Matrix => [[p + q * matrix[0][0], q * matrix[0][1]], [q * matrix[1][0], p + q * matrix[1][1]]];
  if (!values) {
    const q = (size ** t * Math.sin(t * turn)) / (size * Math.sin(turn));
    return of(q, size ** t * Math.cos(t * turn) - q * size * Math.cos(turn));
  }
  const [one, other] = values;
  if (other <= 0 || isNone(other, one)) return undefined;
  const q = one - other > 1e-9 ? (one ** t - other ** t) / (one - other) : t * one ** (t - 1);
  return of(q, one ** t - q * one);
}

/** Whether the steps lie on curves: see `power`. */
export const hasCurves = (matrix: Matrix) => power(matrix, 0.5) !== undefined;

/** Where the system is at time t. Whole times are the products themselves, with no rounding of their own; between them it follows the curve, or else the straight line. */
export function at(matrix: Matrix, third: number, start: readonly number[], t: number): number[] {
  const [x = 0, y = 0, z] = start;
  const whole = Math.floor(t + 1e-9);
  const along = t - whole;
  let point: Pair = [x, y];
  for (let k = 0; k < whole; k++) point = applyMatrix(matrix, point);
  if (along > 1e-9) {
    const curve = power(matrix, along);
    const next = applyMatrix(matrix, point);
    point = curve ? applyMatrix(curve, point) : [point[0] + along * (next[0] - point[0]), point[1] + along * (next[1] - point[1])];
  }
  return z === undefined ? [...point] : [...point, z * third ** (along > 1e-9 ? t : whole)];
}

/** The curve through `start` in both directions, or only forward, as far as it stays near a picture of ±range. */
export function curve(matrix: Matrix, third: number, start: readonly number[], range: number, isForward = false): number[][] {
  const [x = 0, y = 0, z] = start;
  const half = (way: number) => {
    const points: number[][] = [];
    for (let i = 1; i <= 400; i++) {
      const t = (way * i) / 10;
      const step = power(matrix, t);
      if (!step) break;
      const point = [...applyMatrix(step, [x, y]), ...(z === undefined ? [] : [z * third ** t])];
      points.push(point);
      const size = Math.hypot(...point);
      if (size > 3 * range || size < range / 200) break;
    }
    return points;
  };
  return [...(isForward ? [] : half(-1).reverse()), [...start], ...half(1)];
}

/** x after each step from 0 to `steps`, for a matrix of any size. */
export function chain(matrix: readonly (readonly number[])[], start: readonly number[], steps: number): number[][] {
  const points = [[...start]];
  for (let k = 0; k < steps; k++) points.push(matrix.map((row) => row.reduce((sum, n, i) => sum + n * (points[k]?.[i] ?? 0), 0)));
  return points;
}

/** The Google matrix: each page shares its rank equally between the pages it links to. `links[j]` holds the numbers, from 1, of the pages that page j links to. */
export const googleMatrix = (links: readonly (readonly number[])[]) => links.map((_, i) => links.map((to) => (to.includes(i + 1) ? 1 / to.length : 0)));

/** The four points of the curve from place j to place i of a ring, bent so that the way back is another one. */
export function wayBetween(places: readonly Pair[], j: number, i: number): [Pair, Pair, Pair, Pair] {
  const from: Pair = places[j] ?? [0, 0];
  const to: Pair = places[i] ?? [0, 0];
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const apart = Math.abs(i - j);
  // A link past one neighbour would run behind it: it bends to the middle of the ring, and its way back further. With these two no arrowhead of the book's eight pages lies on another link.
  const isPast = places.length > 4 && Math.min(apart, places.length - apart) === 2;
  const inward = Math.sign((from[0] + to[0]) * dy - (from[1] + to[1]) * dx);
  const bend = isPast ? inward * (j < i ? 0.14 : 0.26) : 0.18;
  const part = (s: number): Pair => [from[0] + s * dx - bend * dy, from[1] + s * dy + bend * dx];
  return [from, part(1 / 3), part(2 / 3), to];
}

/** The point of such a curve at s, from 0 to 1. */
export function alongWay([a, b, c, d]: readonly [Pair, Pair, Pair, Pair], s: number): Pair {
  const mixed = (i: 0 | 1) => (1 - s) ** 3 * a[i] + 3 * (1 - s) ** 2 * s * b[i] + 3 * (1 - s) * s ** 2 * c[i] + s ** 3 * d[i];
  return [mixed(0), mixed(1)];
}
