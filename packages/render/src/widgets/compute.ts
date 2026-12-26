import type { Compiled } from '../expr.js';

export const PLOT = { width: 600, height: 360, samples: 300 } as const;

interface Box {
  yMin: number;
  yMax: number;
  sx: (x: number) => number;
  sy: (y: number) => number;
}
export type Plotted = Box & { d: string };

/**
 * The two sides of a jump of f between a and b, or undefined when f is continuous there. Narrowing in on the steepest
 * part keeps shrinking a continuous rise, however slowly, but not a jump. f is in SVG units: a rise below 1 is too small to see.
 */
function findJump(f: (x: number) => number, a: number, b: number): [number, number] | undefined {
  let [fa, fb] = [f(a), f(b)];
  let halfway = Infinity;
  for (let i = 0; i < 40; i++) {
    if (Math.abs(fb - fa) < 1) return undefined;
    if (i === 20) halfway = Math.abs(fb - fa);
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (!Number.isFinite(fm)) return [a, b];
    if (Math.abs(fm - fa) > Math.abs(fb - fm)) [b, fb] = [mid, fm];
    else [a, fa] = [mid, fm];
  }
  return Math.abs(fb - fa) > 0.9 * halfway ? [a, b] : undefined;
}

/** The y range of one curve, from its finite values in rising order. */
function curveRange(finite: readonly number[]): Pair {
  // Clip the outer 2 % when it is much of the height, so one asymptote does not flatten the rest of the curve.
  const yMin = finite[Math.floor(finite.length * 0.02)] ?? -1;
  const yMax = finite[Math.ceil(finite.length * 0.98) - 1] ?? 1;
  const [low = yMin, high = yMax] = [finite[0], finite.at(-1)];
  return high - low <= 1.5 * (yMax - yMin) ? [low, high] : [yMin, yMax];
}

/**
 * One y range for all curves, from the lowest curve to the highest. A curve more than 10 times as high as the others
 * together, such as one with an asymptote, is cut off so that they keep a fifth of the height, if a quarter of it still shows.
 */
function sharedRange(curves: readonly (readonly number[])[]): Pair {
  const known = curves.map((ys) => ys.filter(Number.isFinite).sort((a, b) => a - b)).filter((finite) => finite.length > 0);
  const [first, ...rest] = known.map((finite) => ({ finite, range: curveRange(finite) })).sort((a, b) => a.range[1] - a.range[0] - (b.range[1] - b.range[0]));
  let [yMin, yMax] = first?.range ?? [-1, 1];
  for (const { finite, range: [low, high] } of rest) {
    const height = yMax - yMin;
    const [bottom, top] = [yMin - 2 * height, yMax + 2 * height];
    const cut = height >= 1e-9 && high - low > 10 * height && finite.filter((y) => y >= bottom && y <= top).length >= finite.length / 4;
    [yMin, yMax] = [Math.min(yMin, cut ? Math.max(low, bottom) : low), Math.max(yMax, cut ? Math.min(high, top) : high)];
  }
  return [yMin, yMax];
}

/**
 * Samples each y = f(x) and returns SVG paths in one PLOT-sized box, with the y range taken from the finite values and
 * the finite ones in `include`. A path breaks at gaps, jumps and asymptotes instead of drawing across them, and
 * reaches both sides of a jump, so a step narrower than two samples still shows.
 */
export function plotPaths(fs: readonly Compiled[], xMin: number, xMax: number, params: Record<string, number>, include: readonly number[] = []): Box & { paths: string[] } {
  const xs = Array.from({ length: PLOT.samples + 1 }, (_, i) => xMin + ((xMax - xMin) * i) / PLOT.samples);
  const curves = fs.map((f) => xs.map((x) => f({ ...params, x })));
  let [yMin, yMax] = sharedRange(curves);
  const wanted = include.filter(Number.isFinite);
  [yMin, yMax] = [Math.min(yMin, ...wanted), Math.max(yMax, ...wanted)];
  if (yMax - yMin < 1e-9) [yMin, yMax] = [yMin - 1, yMax + 1];
  const sx = (x: number) => ((x - xMin) / (xMax - xMin)) * PLOT.width;
  const sy = (y: number) => PLOT.height - ((y - yMin) / (yMax - yMin)) * PLOT.height;
  const visible = (py: number) => Number.isFinite(py) && Math.abs(py - PLOT.height / 2) < PLOT.height * 2;
  const point = (command: 'M' | 'L', x: number, py: number) => `${command}${sx(x).toFixed(1)} ${py.toFixed(1)}`;
  const paths = fs.map((f, curve) => {
    const height = (x: number) => sy(f({ ...params, x }));
    let d = '';
    let previous: number | undefined;
    xs.forEach((x, i) => {
      const py = sy(curves[curve]?.[i] ?? NaN);
      if (!visible(py)) {
        previous = undefined;
        return;
      }
      const jump = previous === undefined ? undefined : findJump(height, previous, x);
      if (previous !== undefined && jump) {
        const [before, after] = jump;
        const [end, start] = [height(before), height(after)];
        if (visible(end) && !findJump(height, previous, before)) d += point('L', before, end);
        const reaches = visible(start) && !findJump(height, after, x);
        d += reaches ? point('M', after, start) + point('L', x, py) : point('M', x, py);
      } else d += point(previous === undefined ? 'M' : 'L', x, py);
      previous = x;
    });
    return d;
  });
  return { paths, yMin, yMax, sx, sy };
}

/** `plotPaths` for one curve. */
export function plotPath(f: Compiled, xMin: number, xMax: number, params: Record<string, number>, include?: readonly number[]): Plotted {
  const { paths: [d = ''], ...box } = plotPaths([f], xMin, xMax, params, include);
  return { d, ...box };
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
 * On a smooth curve the left and right slopes meet as the step h shrinks; at a corner or jump the difference stays, and
 * at a vertical tangent the slope itself keeps growing.
 */
export function slopeAt(f: Compiled, x: number, span: number, h = span * 1e-6): number | undefined {
  const at = f({ x });
  const sides = (h: number) => [(at - f({ x: x - h })) / h, (f({ x: x + h }) - at) / h] as const;
  const [left, right] = sides(h);
  const [farLeft, farRight] = sides(10 * h);
  const slope = (left + right) / 2;
  if (!Number.isFinite(slope)) return undefined;
  const gap = Math.abs(right - left);
  const rounding = roundingNear(f, x, h) / h;
  const tolerance = rounding + 1e-4 * Math.max(Math.abs(left), Math.abs(right));
  if (gap > tolerance && gap > Math.abs(farRight - farLeft) / 2) return undefined;
  // Still growing, by more than the rounding errors of a smaller step: that step either settles on a steep slope or grows on.
  const growth = Math.abs(slope) - Math.abs(farLeft + farRight) / 2;
  if (growth > 0.01 * Math.abs(slope) && growth * h > 10 * roundingNear(f, x, h / 10)) {
    return h > span * 3e-10 ? slopeAt(f, x, span, h / 10) : undefined;
  }
  // Zero when it is only rounding, or when it still falls towards zero with the step, as for x^3 at 0.
  return Math.abs(slope) < Math.max(rounding, Math.abs(farLeft + farRight) / 10) ? 0 : slope;
}

/**
 * f(x), or undefined where f has no value. A value made of rounding errors is not one: at a pole that x only just misses
 * it is far above the values beside it, so there is none, and at a zero it is far below them, so it is 0.
 */
export function valueAt(f: Compiled, x: number, span: number): number | undefined {
  const y = f({ x });
  if (!Number.isFinite(y)) return undefined;
  const h = span * 1e-6;
  const beside = [x - h, x + h].map((x) => Math.abs(f({ x }))).filter(Number.isFinite);
  if (Math.abs(y) > 1e3 * Math.max(1, ...beside)) return undefined;
  const nearZero = beside.length === 2 && Math.abs(y) < 1e-8 * Math.min(...beside);
  // With a step this small, only rounding is left of the differences, also close to a pole.
  return nearZero || Math.abs(y) < roundingNear(f, x, h / 1000) ? 0 : y;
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
 * Where the text of the vectors' names starts, outwards from their tips, and the margin around a picture of ±half that
 * keeps every name whole. Names are joined when their tips are too close to tell apart; a label that would run into
 * another one moves away from the x-axis to a free row.
 */
export function tipLabels(tips: readonly { name: string; at: Pair }[], half: number): { labels: { names: string[]; at: Pair }[]; margin: number } {
  const groups: { names: string[]; at: Pair }[] = [];
  for (const { name, at } of tips) {
    const near = groups.find((g) => Math.hypot(g.at[0] - at[0], g.at[1] - at[1]) < 20);
    if (near) near.names.push(name);
    else groups.push({ names: [name], at });
  }
  // At font size 20 a name is less than 24 wide, a comma with its space 9, and a row less than 20 high.
  const width = (names: string[]) => 33 * names.length - 9;
  const left = ({ names, at: [x] }: { names: string[]; at: Pair }) => (x < 0 ? x - width(names) : x);
  const labels: { names: string[]; at: Pair }[] = [];
  for (const { names, at: [tipX, tipY] } of groups.sort((a, b) => Math.abs(a.at[1]) - Math.abs(b.at[1]))) {
    const x = tipX + (tipX < 0 ? -8 : 8);
    let y = tipY + (tipY > 0 ? 20 : -6);
    const from = left({ names, at: [x, y] });
    const inTheWay = () => labels.find((l) => Math.abs(l.at[1] - y) < 20 && left(l) < from + width(names) && from < left(l) + width(l.names));
    for (let other = inTheWay(); other; other = inTheWay()) y = other.at[1] + (tipY > 0 ? 22 : -22);
    labels.push({ names, at: [x, y] });
  }
  return { labels, margin: Math.max(28, ...labels.flatMap(({ names, at: [x, y] }) => [Math.abs(x) + width(names) - half, Math.abs(y) + (y > 0 ? 8 : 20) - half])) };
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
