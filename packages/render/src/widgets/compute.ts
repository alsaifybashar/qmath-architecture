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
 * Whether `height` grows without end towards x, seen from three distances that shrink by 1000: at a top it settles, and at
 * a pole, even that of a logarithm, the second step adds as much as the first. `low` is the height of the points around.
 */
function growsAt(height: (x: number) => number, x: number, width: number, low: number): boolean {
  const [first, second, third] = [1e-2, 1e-5, 1e-8].map((part) => Math.max(height(x - part * width), height(x + part * width))) as [number, number, number];
  const step = second - first;
  return step > 0.1 * (first - low) && step > 1e-9 * Math.abs(second) && third - second > 0.9 * step;
}

/** Where f rises above all bounds between a and b, or undefined. `side` is -1 for a fall. */
function findPole(f: (x: number) => number, a: number, b: number, side: 1 | -1): number | undefined {
  const height = (x: number) => {
    const y = side * f(x);
    return Number.isNaN(y) ? -Infinity : y;
  };
  if (height(a) === Infinity) return a;
  if (height(b) === Infinity) return b;
  const [width, low] = [b - a, Math.min(height(a), height(b))];
  for (let i = 0; i < 60; i++) {
    const [left, right] = [a + (b - a) / 3, b - (b - a) / 3];
    const [atLeft, atRight] = [height(left), height(right)];
    if (atLeft === Infinity) return left;
    if (atRight === Infinity) return right;
    if (atLeft < atRight) a = left;
    else b = right;
  }
  return growsAt(height, (a + b) / 2, width, low) ? (a + b) / 2 : undefined;
}

/** The samples of f, infinite at a pole, where rounding can make 1/(x-1.1) at 1.1 a huge number instead. */
function samplesOf(f: (x: number) => number, xs: readonly number[]): number[] {
  const ys = xs.map(f);
  return ys.map((y, i) => {
    const beside = [ys[i - 1], ys[i + 1]].filter((other) => other !== undefined && Number.isFinite(other)) as number[];
    const side = Math.sign(y - (beside[0] ?? NaN));
    if (!Number.isFinite(y) || !beside.every((other) => side * (y - other) > 0)) return y;
    const [x = NaN, next = NaN] = i > 0 ? [xs[i], xs[i - 1]] : [xs[0], xs[1]];
    return growsAt((x) => side * f(x), x, Math.abs(x - next), Math.min(...beside.map((other) => side * other))) ? side * Infinity : y;
  });
}

/** Where f has a pole between a and b with a rise on one side and a fall on the other, such as that of 1/x. */
function findOddPole(f: (x: number) => number, a: number, b: number): number | undefined {
  const step = Math.abs(f(b) - f(a));
  if (!(step > 0)) return undefined;
  const jump = findJump((x) => (f(x) / step) * 1000, a, b);
  if (!jump) return undefined;
  const [before, after] = jump;
  const middle = (before + after) / 2;
  if (Math.abs(f(middle)) === Infinity) return middle;
  return Math.abs(f(after) - f(before)) > 1000 * step ? before : undefined;
}

/** Whether the highest or lowest of the samples lies at a pole. */
function hasPole(f: (x: number) => number, xs: readonly number[], ys: readonly number[]): boolean {
  return ([1, -1] as const).some((side) => {
    const top = ys.reduce((best, y, i) => (Number.isFinite(y) && side * y > side * (ys[best] ?? NaN) ? i : best), ys.findIndex(Number.isFinite));
    const [a, x, b] = [xs[top - 1] ?? xs[top], xs[top], xs[top + 1] ?? xs[top]];
    if (a === undefined || x === undefined || b === undefined) return false;
    return findPole(f, a, b, side) !== undefined;
  });
}

/**
 * One y range for all curves. The flattest curve that is not constant is the measure: a curve with a pole, and any curve
 * more than 1000 times as high, is cut off 2 of its heights above and below it, if a quarter of that curve still shows.
 * So the flattest keeps a fifth of the picture beside poles, and an ordinary top is never cut off.
 */
function sharedRange(fs: readonly ((x: number) => number)[], xs: readonly number[], curves: readonly (readonly number[])[]): Pair {
  const height = ([low, high]: Pair) => high - low;
  const known = curves.flatMap((ys, i) => {
    const finite = ys.filter(Number.isFinite).sort((a, b) => a - b);
    const [f, low, high] = [fs[i], finite[0], finite.at(-1)];
    if (f === undefined || low === undefined || high === undefined) return [];
    if (fs.length === 1) return [{ finite, pole: false, range: curveRange(finite) }];
    const pole = hasPole(f, xs, ys);
    return [{ finite, pole, range: pole ? curveRange(finite) : ([low, high] as const) }];
  });
  const [flattest] = known.map(({ range }) => range).filter((range) => height(range) >= 1e-9).sort((a, b) => height(a) - height(b));
  const shown = known.map(({ finite, pole, range }): Pair => {
    if (!flattest || !(pole || height(range) > 1000 * height(flattest))) return range;
    const [bottom, top] = [flattest[0] - 2 * height(flattest), flattest[1] + 2 * height(flattest)];
    if (finite.filter((y) => y >= bottom && y <= top).length < finite.length / 4) return range;
    return [Math.max(range[0], bottom), Math.min(range[1], top)];
  });
  return shown.length > 0 ? [Math.min(...shown.map(([low]) => low)), Math.max(...shown.map(([, high]) => high))] : [-1, 1];
}

/**
 * Samples each y = f(x) and returns SVG paths in one PLOT-sized box, with the y range taken from the finite values and
 * the finite ones in `include`. A path breaks at gaps, jumps and asymptotes instead of drawing across them, and
 * reaches both sides of a jump, so a step narrower than two samples still shows. Beside other curves, where the range is
 * not its own, a path also follows its curve out of the picture; alone it stays as lessons have always shown it.
 */
export function plotPaths(fs: readonly Compiled[], xMin: number, xMax: number, params: Record<string, number>, include: readonly number[] = []): Box & { paths: string[] } {
  const xs = Array.from({ length: PLOT.samples + 1 }, (_, i) => xMin + ((xMax - xMin) * i) / PLOT.samples);
  const ats = fs.map((f) => (x: number) => f({ ...params, x }));
  const curves = ats.map((at) => (fs.length > 1 ? samplesOf(at, xs) : xs.map(at)));
  let [yMin, yMax] = sharedRange(ats, xs, curves);
  const wanted = include.filter(Number.isFinite);
  [yMin, yMax] = [Math.min(yMin, ...wanted), Math.max(yMax, ...wanted)];
  if (yMax - yMin < 1e-9) [yMin, yMax] = [yMin - 1, yMax + 1];
  const sx = (x: number) => ((x - xMin) / (xMax - xMin)) * PLOT.width;
  const sy = (y: number) => PLOT.height - ((y - yMin) / (yMax - yMin)) * PLOT.height;
  const visible = (py: number) => Number.isFinite(py) && Math.abs(py - PLOT.height / 2) < PLOT.height * 2;
  const point = (command: 'M' | 'L', x: number, py: number) => `${command}${sx(x).toFixed(1)} ${py.toFixed(1)}`;
  const paths = ats.map((at, curve) => {
    const height = (x: number) => sy(at(x));
    /** The last point of the curve on its way from x to a point far outside the picture. */
    const edge = (command: 'M' | 'L', x: number, outside: number) => {
      for (let i = 0; i < 40; i++) {
        const mid = (x + outside) / 2;
        if (visible(height(mid))) x = mid;
        else outside = mid;
      }
      return point(command, x, height(x));
    };
    const poleBetween = (i: number) => {
      const [y0 = NaN, y1 = NaN, y2 = NaN, y3 = NaN] = [i - 2, i - 1, i, i + 1].map((k) => curves[curve]?.[k]);
      const [a, b] = [xs[i - 1] ?? NaN, xs[i] ?? NaN];
      const rises = [y1 - y0, y2 - y3].filter(Number.isFinite);
      const side = Math.sign(rises[0] ?? 0);
      const isTop = (side === 1 || side === -1) && rises.every((rise) => rise * side > 0);
      const even = isTop ? findPole(at, a, b, side) : undefined;
      if (even !== undefined) return even;
      // Two branches such as those of 1/x are further apart than each of them moves beside the pole. A smooth curve is not.
      return Math.abs(y2 - y1) > rises.reduce((sum, rise) => sum + Math.abs(rise), 0) ? findOddPole(at, a, b) : undefined;
    };
    let d = '';
    let previous: number | undefined;
    let outside: number | undefined;
    xs.forEach((x, i) => {
      const py = sy(curves[curve]?.[i] ?? NaN);
      const pole = fs.length > 1 && previous !== undefined && visible(py) ? poleBetween(i) : undefined;
      if (!visible(py) || pole !== undefined) {
        outside = fs.length > 1 && !Number.isNaN(py) ? (pole ?? x) : undefined;
        if (previous !== undefined && outside !== undefined) d += edge('L', previous, outside);
        previous = undefined;
        if (pole === undefined) return;
      }
      if (outside !== undefined) {
        d += edge('M', x, outside) + point('L', x, py);
        [previous, outside] = [x, undefined];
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
