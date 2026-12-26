import type { Compiled } from '../expr.js';

export const PLOT = { width: 600, height: 360, samples: 300 } as const;

export interface Plotted {
  d: string;
  yMin: number;
  yMax: number;
  sx: (x: number) => number;
  sy: (y: number) => number;
}

/** Whether f jumps between a and b: narrowing in on the steepest part shrinks a continuous rise, but not a jump. */
function jumps(f: (x: number) => number, a: number, b: number): boolean {
  let [fa, fb] = [f(a), f(b)];
  const start = Math.abs(fb - fa);
  for (let i = 0; i < 40; i++) {
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (!Number.isFinite(fm)) return true;
    if (Math.abs(fm - fa) > Math.abs(fb - fm)) [b, fb] = [mid, fm];
    else [a, fa] = [mid, fm];
  }
  return Math.abs(fb - fa) > start / 2;
}

/**
 * Samples y = f(x) and returns an SVG path in a PLOT-sized box, with the y range taken from the finite values and
 * the finite ones in `include`. The path breaks at gaps, jumps and asymptotes instead of drawing across them.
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
  const wanted = include.filter(Number.isFinite);
  [yMin, yMax] = [Math.min(yMin, ...wanted), Math.max(yMax, ...wanted)];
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
      const joined = previous !== undefined && (Math.abs(py - previous) < PLOT.height / 20 || !jumps((v) => f({ ...params, x: v }), xs[i - 1] ?? x, x));
      d += `${joined ? 'L' : 'M'}${sx(x).toFixed(1)} ${py.toFixed(1)}`;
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

/** The values a slider visits: both ends, the round values between them (0 included) and the author's starting value. */
export function sliderStops(min: number, max: number, start: number): number[] {
  const step = 10 ** Math.floor(Math.log10((max - min) / 50));
  const first = Math.ceil(min / step);
  const round = Array.from({ length: Math.floor(max / step) - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(15)));
  return [...new Set([min, ...round, start, max])].sort((a, b) => a - b);
}

/**
 * The size of the rounding errors in f close to x. Fourth differences cancel a smooth curve and leave the errors; taking
 * them on each side of x keeps a corner or jump at x itself out.
 */
function roundingNear(f: Compiled, x: number, h: number): number {
  const errors = [-1, 1].flatMap((side) => {
    const y = Array.from({ length: 12 }, (_, i) => f({ x: x + side * h * (i + 1) }));
    return y.slice(4).map((last, i) => Math.abs((y[i] ?? NaN) - 4 * (y[i + 1] ?? NaN) + 6 * (y[i + 2] ?? NaN) - 4 * (y[i + 3] ?? NaN) + last));
  });
  return Math.max(16 * Number.EPSILON * Math.max(1, Math.abs(f({ x }))), ...errors.filter(Number.isFinite).map((e) => 4 * e));
}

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
  const rounding = roundingNear(f, x, h) / h;
  const tolerance = rounding + 1e-4 * Math.max(Math.abs(left), Math.abs(right));
  if (gap > tolerance && gap > Math.abs(farRight - farLeft) / 2) return undefined;
  // Zero when it is only rounding, or when it still falls towards zero with the step, as for x^3 at 0.
  return Math.abs(slope) < Math.max(rounding, Math.abs(farLeft + farRight) / 10) ? 0 : slope;
}

/** The midpoint sum of n rectangles under f from a to b; NaN when f has no value at a midpoint. */
export function midpointSum(f: Compiled, a: number, b: number, n: number): { sum: number; bars: { x: number; height: number }[] } {
  const width = (b - a) / n;
  const bars = Array.from({ length: n }, (_, i) => ({ x: a + i * width, height: f({ x: a + (i + 0.5) * width }) }));
  const sum = bars.reduce((total, bar) => total + bar.height * width, 0);
  const size = bars.reduce((total, bar) => total + Math.abs(bar.height * width), 0);
  if (!Number.isFinite(sum)) return { sum: NaN, bars };
  return { sum: Math.abs(sum) < 1e-12 * size ? 0 : sum, bars };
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

/**
 * Where to write the vectors' names, joined when their tips are too close for separate ones, and the margin around a
 * picture of ±half that keeps every name whole.
 */
export function tipLabels(tips: readonly { name: string; at: Pair }[], half: number): { labels: { names: string[]; at: Pair }[]; margin: number } {
  const labels: { names: string[]; at: Pair }[] = [];
  for (const { name, at } of tips) {
    const near = labels.find((l) => Math.hypot(l.at[0] - at[0], l.at[1] - at[1]) < 20);
    if (near) near.names.push(name);
    else labels.push({ names: [name], at });
  }
  return { labels, margin: Math.max(28, ...labels.map(({ names, at }) => Math.abs(at[0]) + 8 + 32 * names.length - half)) };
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
