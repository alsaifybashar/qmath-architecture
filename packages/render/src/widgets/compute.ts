import type { Compiled } from '../expr.js';

export const PLOT = { width: 600, height: 360, samples: 300 } as const;

export interface Plotted {
  d: string;
  yMin: number;
  yMax: number;
  sx: (x: number) => number;
  sy: (y: number) => number;
}

/**
 * Samples y = f(x) and returns an SVG path in a PLOT-sized box, with the y range taken from the finite values and
 * `include`. The path breaks at gaps and asymptotes (non-finite values or jumps taller than the box) instead of drawing across them.
 */
export function plotPath(f: Compiled, xMin: number, xMax: number, params: Record<string, number>, include: readonly number[] = []): Plotted {
  const xs = Array.from({ length: PLOT.samples + 1 }, (_, i) => xMin + ((xMax - xMin) * i) / PLOT.samples);
  const ys = xs.map((x) => f({ ...params, x }));
  const finite = ys.filter(Number.isFinite).sort((a, b) => a - b);
  // Clip the outer 2 % when it is much of the height, so one asymptote does not flatten the rest of the curve.
  let yMin = finite[Math.floor(finite.length * 0.02)] ?? -1;
  let yMax = finite[Math.ceil(finite.length * 0.98) - 1] ?? 1;
  const [low = yMin, high = yMax] = [finite[0], finite.at(-1)];
  if (high - low <= 1.5 * (yMax - yMin)) [yMin, yMax] = [low, high];
  [yMin, yMax] = [Math.min(yMin, ...include), Math.max(yMax, ...include)];
  if (yMax - yMin < 1e-9) [yMin, yMax] = [yMin - 1, yMax + 1];
  const sx = (x: number) => ((x - xMin) / (xMax - xMin)) * PLOT.width;
  const sy = (y: number) => PLOT.height - ((y - yMin) / (yMax - yMin)) * PLOT.height;
  let d = '';
  let previous: number | undefined;
  xs.forEach((x, i) => {
    const y = ys[i] ?? NaN;
    const py = sy(y);
    const visible = Number.isFinite(py) && Math.abs(py - PLOT.height / 2) < PLOT.height * 2;
    if (!visible) previous = undefined;
    else {
      d += `${previous === undefined || Math.abs(py - previous) > PLOT.height ? 'M' : 'L'}${sx(x).toFixed(1)} ${py.toFixed(1)}`;
      previous = py;
    }
  });
  return { d, yMin, yMax, sx, sy };
}

/** Where y = 0 (or x = 0) falls in the box, when it is inside it. */
export function axisAt(min: number, max: number, size: number, flip: boolean): number | undefined {
  if (min > 0 || max < 0) return undefined;
  const t = (0 - min) / (max - min);
  return (flip ? 1 - t : t) * size;
}

/** A slider step that is a power of ten, so round values such as x = 1 can be reached. */
export const sliderStep = (min: number, max: number) => 10 ** Math.floor(Math.log10((max - min) / 50));

/**
 * The slope of f at x, or undefined where f has no tangent with a slope (a gap, jump, corner or vertical tangent).
 * On a smooth curve the left and right slopes meet as the step shrinks; anywhere else the difference between them stays.
 */
export function slopeAt(f: Compiled, x: number, span: number): number | undefined {
  const at = f({ x });
  const sides = (h: number) => [(at - f({ x: x - h })) / h, (f({ x: x + h }) - at) / h] as const;
  const h = span * 1e-6;
  const [left, right] = sides(h);
  const [farLeft, farRight] = sides(10 * h);
  const slope = (left + right) / 2;
  if (!Number.isFinite(slope)) return undefined;
  const gap = Math.abs(right - left);
  const rounding = (16 * Number.EPSILON * Math.max(1, Math.abs(at))) / h;
  const tolerance = rounding + 1e-4 * Math.max(Math.abs(left), Math.abs(right));
  if (gap > tolerance && gap > Math.abs(farRight - farLeft) / 2) return undefined;
  return Math.abs(slope) < rounding ? 0 : slope;
}

/** The midpoint sum of n rectangles under f from a to b; NaN when f has no value at a midpoint. */
export function midpointSum(f: Compiled, a: number, b: number, n: number): { sum: number; bars: { x: number; height: number }[] } {
  const width = (b - a) / n;
  const bars = Array.from({ length: n }, (_, i) => ({ x: a + i * width, height: f({ x: a + (i + 0.5) * width }) }));
  const sum = bars.reduce((total, bar) => total + bar.height * width, 0);
  return { sum: Number.isFinite(sum) ? sum : NaN, bars };
}

export type Pair = readonly [number, number];
export type Matrix = readonly [Pair, Pair];

export const applyMatrix = ([[a, b], [c, d]]: Matrix, [x, y]: Pair): Pair => [a * x + b * y, c * x + d * y];
export const determinant = ([[a, b], [c, d]]: Matrix) => a * d - b * c;

/** The whole number of units, at least 2, that the view needs in each direction, and the distance between grid lines. */
export function matrixView(points: readonly Pair[]): { extent: number; grid: number } {
  const extent = Math.max(2, Math.ceil(Math.max(...points.flat().map(Math.abs)) - 1e-9));
  return { extent, grid: 10 ** Math.max(0, Math.ceil(Math.log10(extent / 10))) };
}

/** An arrow between two SVG points, or nothing when they are the same. */
export function arrowPath([x1, y1]: Pair, [x2, y2]: Pair): string {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 0.5) return '';
  const [ux, uy] = [((x2 - x1) / length) * 9, ((y2 - y1) / length) * 9];
  const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return `M${p(x1, y1)}L${p(x2, y2)}M${p(x2 - ux - uy / 2, y2 - uy + ux / 2)}L${p(x2, y2)}L${p(x2 - ux + uy / 2, y2 - uy - ux / 2)}`;
}

export const SURFACE = { size: 360, grid: 24 } as const;

/**
 * A wireframe of z = f(x, y) over [-range, range]², turned by `angle` radians about the z axis and seen from above
 * at a fixed tilt. Returns SVG polyline point lists (rows then columns); non-finite heights break a line.
 */
export function surfaceLines(f: Compiled, range: number, angle: number): string[] {
  const n = SURFACE.grid;
  const at = (i: number) => -range + (2 * range * i) / n;
  const z = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => f({ x: at(i), y: at(j) })));
  const finite = z.flat().filter(Number.isFinite);
  const zMax = Math.max(1e-9, ...finite.map(Math.abs));
  const scale = SURFACE.size / (4 * range);
  const [cos, sin, tilt] = [Math.cos(angle), Math.sin(angle), 0.5];
  const project = (i: number, j: number) => {
    const height = z[i]?.[j] ?? NaN;
    if (!Number.isFinite(height)) return undefined;
    const x = at(i) * cos - at(j) * sin;
    const y = at(i) * sin + at(j) * cos;
    return `${(SURFACE.size / 2 + x * scale).toFixed(1)},${(SURFACE.size / 2 + y * scale * tilt - (height / zMax) * range * scale).toFixed(1)}`;
  };
  const lines: string[] = [];
  const pushLine = (points: (string | undefined)[]) => {
    let run: string[] = [];
    for (const p of [...points, undefined]) {
      if (p !== undefined) {
        run.push(p);
        continue;
      }
      if (run.length > 1) lines.push(run.join(' '));
      run = [];
    }
  };
  for (let i = 0; i <= n; i++) pushLine(Array.from({ length: n + 1 }, (_, j) => project(i, j)));
  for (let j = 0; j <= n; j++) pushLine(Array.from({ length: n + 1 }, (_, i) => project(i, j)));
  return lines;
}
