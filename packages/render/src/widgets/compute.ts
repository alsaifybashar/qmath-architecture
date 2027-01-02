import { compileExact, type Compiled } from '../expr.js';
import { formatNumber, type RenderLocale } from '../messages.js';

export const PLOT = { width: 600, height: 360, samples: 300 } as const;

interface Box {
  yMin: number;
  yMax: number;
  sx: (x: number) => number;
  sy: (y: number) => number;
}
export type Plotted = Box & { d: string };

/** Whether a height in SVG units lies in the picture. */
export const isInside = (py: number) => Math.abs(py - PLOT.height / 2) < PLOT.height / 2 + 1;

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

type Side = 1 | -1;

/** f(x), or -f(x) for the side -1, so that a pole on either side is a rise. Where f has no value there is nothing to rise. */
const heightOf = (f: (x: number) => number, side: Side) => (x: number) => {
  const y = side * f(x);
  return Number.isNaN(y) ? -Infinity : y;
};

/**
 * Whether `height` grows without end towards x, seen from three distances that shrink by 1000: at a top it settles, and at
 * a pole, even that of a logarithm, the second step adds as much as the first. `ends` are the heights of the points around.
 */
function growsAt(height: (x: number) => number, x: number, width: number, ends: readonly number[]): boolean {
  const [first, second, third] = [1e-2, 1e-5, 1e-8].map((part) => Math.max(height(x - part * width), height(x + part * width))) as [number, number, number];
  if (third === Infinity) return true;
  const step = second - first;
  return step > 0.1 * (first - Math.min(...ends.filter(Number.isFinite))) && step > 1e-9 * Math.abs(second) && third - second > 0.9 * step;
}

/** The samples of f, infinite at a pole, where rounding can make 1/(x-1.1) at 1.1 a huge number instead. */
function samplesOf(f: (x: number) => number, xs: readonly number[]): number[] {
  const ys = xs.map(f);
  const width = (xs[1] ?? NaN) - (xs[0] ?? NaN);
  return ys.map((y, i) => {
    const beside = [ys[i - 1] ?? NaN, ys[i + 1] ?? NaN].filter(Number.isFinite);
    const side = y > (beside[0] ?? NaN) ? 1 : -1;
    const isTop = Number.isFinite(y) && beside.length > 0 && beside.every((other) => side * (y - other) > 0);
    return isTop && growsAt(heightOf(f, side), xs[i] ?? NaN, width, beside.map((other) => side * other)) ? side * Infinity : y;
  });
}

/** Where f rises above all bounds between a and b, or undefined. */
function findTopPole(f: (x: number) => number, a: number, b: number, side: Side): number | undefined {
  const height = heightOf(f, side);
  const [width, ends] = [b - a, [height(a), height(b)]];
  const startsWithout = ends[0] === -Infinity;
  for (let i = 0; i < 60; i++) {
    const [left, right] = [a + (b - a) / 3, b - (b - a) / 3];
    const [atLeft, atRight] = [height(left), height(right)];
    // Two points without a value say nothing: go on towards the end that has one.
    if (atLeft < atRight || (atRight === -Infinity && startsWithout)) a = left;
    else b = right;
  }
  return growsAt(height, (a + b) / 2, width, ends) ? (a + b) / 2 : undefined;
}

/** Where f has a pole between a and b with a rise on one side and none on the other, such as those of 1/x and exp(1/x). */
function findOddPole(f: (x: number) => number, a: number, b: number): number | undefined {
  const width = b - a;
  const ends = [f(a), f(b)];
  let [fa = NaN, fb = NaN] = ends;
  for (let i = 0; i < 50; i++) {
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (!Number.isFinite(fm)) return Number.isNaN(fm) ? undefined : mid;
    const beyondA = fa < fb ? fm < fa : fm > fa;
    const beyondB = fa < fb ? fm > fb : fm < fb;
    // A value beyond one end lies on that end's branch. One between them is on the steeper half, as in findJump.
    if (beyondB || (!beyondA && Math.abs(fm - fa) > Math.abs(fb - fm))) [b, fb] = [mid, fm];
    else [a, fa] = [mid, fm];
  }
  return ([1, -1] as const).some((side) => growsAt(heightOf(f, side), a, width, ends.map((y) => side * y))) ? a : undefined;
}

/** For each sample the pole between it and the one before, if there is one. */
function polesOf(f: (x: number) => number, xs: readonly number[], ys: readonly number[]): (number | undefined)[] {
  return xs.map((b, i) => {
    const a = xs[i - 1];
    if (a === undefined) return undefined;
    const [y0 = NaN, y1 = NaN, y2 = NaN, y3 = NaN] = [i - 2, i - 1, i, i + 1].map((k) => ys[k]);
    const rises = [y1 - y0, y2 - y3].filter((rise) => !Number.isNaN(rise));
    // Both sides when no rise is known: the curve has a value at only one sample here.
    for (const side of [1, -1] as const) {
      const top = rises.every((rise) => side * rise > 0) ? findTopPole(f, a, b, side) : undefined;
      if (top !== undefined) return top;
    }
    // Two branches such as those of 1/x are further apart than each of them moves beside the pole (or as far, when rounding
    // eats the smaller one). A smooth curve is not.
    return y1 !== y2 && Number.isFinite(y2 - y1) && Math.abs(y2 - y1) >= rises.reduce((sum, rise) => sum + Math.abs(rise), 0) ? findOddPole(f, a, b) : undefined;
  });
}

/** The values of a curve in one list for each piece between its poles and gaps. */
function branchesOf(ys: readonly number[], poles: readonly (number | undefined)[]): number[][] {
  const branches: number[][] = [[]];
  ys.forEach((y, i) => {
    if (poles[i] !== undefined || !Number.isFinite(y)) branches.push([]);
    if (Number.isFinite(y)) branches.at(-1)?.push(y);
  });
  return branches.filter((branch) => branch.length > 0);
}

/**
 * One y range for all curves. The flattest curve that is not constant is the measure: a curve with a pole, and any curve
 * more than 1000 times as high, is cut off 2 of its heights above and below it, if a quarter of that curve still shows.
 * So the flattest keeps a fifth of the picture beside poles, and an ordinary top is never cut off. A curve with a pole
 * that has values in less than a quarter of the picture is also cut off when less than that shows and it is more
 * than 10 times as high; then a quarter of each of its branches stays in the range.
 */
function sharedRange(curves: readonly { ys: readonly number[]; poles: readonly (number | undefined)[] }[]): Pair {
  const height = ([low, high]: Pair) => high - low;
  const known = curves.flatMap(({ ys, poles }) => {
    const finite = ys.filter(Number.isFinite).sort((a, b) => a - b);
    const [low, high] = [finite[0], finite.at(-1)];
    if (low === undefined || high === undefined) return [];
    const pole = poles.some((x) => x !== undefined);
    return [{ ys, poles, finite, pole, range: pole || curves.length === 1 ? curveRange(finite) : ([low, high] as const) }];
  });
  const [flattest] = known.map(({ range }) => range).filter((range) => height(range) >= 1e-9).sort((a, b) => height(a) - height(b));
  const shown = known.map(({ ys, poles, finite, pole, range }): Pair => {
    if (!flattest || !(pole || height(range) > 1000 * height(flattest))) return range;
    const [bottom, top] = [flattest[0] - 2 * height(flattest), flattest[1] + 2 * height(flattest)];
    const away = (y: number) => Math.max(bottom - y, y - top, 0);
    /** The furthest of the quarter of these values that is nearest to the flattest curve. */
    const quarterOf = (values: readonly number[]) => [...values].sort((a, b) => away(a) - away(b))[Math.ceil(values.length / 4) - 1] ?? NaN;
    const isShort = pole && finite.length < PLOT.samples / 4;
    const isFar = away(quarterOf(finite)) > 0;
    if (isFar && !(isShort && height(range) > 10 * height(flattest))) return range;
    const kept = isFar ? branchesOf(ys, poles).map(quarterOf) : [];
    return [Math.max(range[0], Math.min(bottom, ...kept)), Math.min(range[1], Math.max(top, ...kept))];
  });
  return shown.length > 0 ? [Math.min(...shown.map(([low]) => low)), Math.max(...shown.map(([, high]) => high))] : [-1, 1];
}

/**
 * Samples each y = f(x) and returns SVG paths in one PLOT-sized box, with the y range taken from the finite values and
 * the finite ones in `include`, or `fixed`. A path breaks at gaps, jumps and asymptotes instead of drawing across them, and
 * reaches both sides of a jump, so a step narrower than two samples still shows. Beside other curves, where the range is
 * not its own, a path also follows its curve out of the picture; alone it does so only at a pole that nothing else shows,
 * such as that of ln(abs(x-0.013)), and otherwise stays as lessons have always shown it.
 */
export function plotPaths(fs: readonly Compiled[], xMin: number, xMax: number, params: Record<string, number>, include: readonly number[] = [], fixed?: Pair): Box & { paths: string[] } {
  const xs = Array.from({ length: PLOT.samples + 1 }, (_, i) => xMin + ((xMax - xMin) * i) / PLOT.samples);
  const alone = fs.length === 1;
  const curves = fs.map((f) => {
    const at = (x: number) => f({ ...params, x });
    const ys = alone ? xs.map(at) : samplesOf(at, xs);
    return { at, ys, poles: polesOf(at, xs, ys) };
  });
  let [yMin, yMax] = fixed ?? sharedRange(curves);
  const wanted = include.filter(Number.isFinite);
  [yMin, yMax] = [Math.min(yMin, ...wanted), Math.max(yMax, ...wanted)];
  if (yMax - yMin < 1e-9) [yMin, yMax] = [yMin - 1, yMax + 1];
  const sx = (x: number) => ((x - xMin) / (xMax - xMin)) * PLOT.width;
  const sy = (y: number) => PLOT.height - ((y - yMin) / (yMax - yMin)) * PLOT.height;
  const visible = (py: number) => Number.isFinite(py) && Math.abs(py - PLOT.height / 2) < PLOT.height * 2;
  const point = (command: 'M' | 'L', x: number, py: number) => `${command}${sx(x).toFixed(1)} ${py.toFixed(1)}`;
  const paths = curves.map(({ at, ys, poles }) => {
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
    let d = '';
    let previous: number | undefined;
    let outside: number | undefined;
    xs.forEach((x, i) => {
      const py = sy(ys[i] ?? NaN);
      const isAway = !alone && !visible(py) && !Number.isNaN(py);
      const jump = previous === undefined || !visible(py) ? undefined : findJump(height, previous, x);
      const isJoined = previous !== undefined && visible(py) && !jump;
      // A pole that does not show, less than 1 high, can be made of rounding errors.
      const pole = !alone || (isJoined && Math.abs(height(poles[i] ?? NaN) - py) >= 1) ? poles[i] : undefined;
      const exit = pole ?? (isAway ? x : undefined);
      if (previous !== undefined && exit !== undefined) {
        d += edge('L', previous, exit);
        previous = undefined;
      }
      if (!visible(py)) {
        previous = undefined;
        outside = isAway ? x : undefined;
        return;
      }
      outside = pole ?? outside;
      if (outside !== undefined) {
        d += edge('M', x, outside) + point('L', x, py);
        [previous, outside] = [x, undefined];
        return;
      }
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

/**
 * The x of the mark of each curve, in SVG units: the point's own, but arrowheads at the same edge of the picture stand
 * side by side, in the order of the legend.
 */
export function markPlaces(x: number, heights: readonly (number | undefined)[]): number[] {
  const edges = heights.map((y) => (y === undefined || isInside(y) ? undefined : y < 0));
  return edges.map((edge, i) => {
    if (edge === undefined) return x;
    const width = 24 * (edges.filter((other) => other === edge).length - 1);
    const before = edges.slice(0, i).filter((other) => other === edge).length;
    return Math.min(Math.max(x - width / 2, 0), PLOT.width - width) + 24 * before;
  });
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

/** The second point (x + h, y) and the slope of the line through both points, or why there is no such line. */
export type Secant = { x: number } & ({ y: number; slope: number } | { why: 'samePoint' | 'noStart' | 'outside' | 'noEnd' | 'inexact' });

/**
 * x + h as the decimal it stands for: 1.2 - 1.1 is 0.09999999999999987 in doubles. The rounding error is that of the
 * larger of the two, so its 15 digits decide. When x or h has more digits, as pi/2 does, the sum stays as it is: rounding
 * could move it past a root or a jump. An end of the graph that is this close is meant, also one such as pi.
 */
function secondPoint(x: number, h: number, xMin: number, xMax: number): number {
  const places = Math.min(100, Math.max(0, 14 - Math.floor(Math.log10(Math.max(Math.abs(x), Math.abs(h))))));
  const toDecimal = (n: number) => Number(n.toFixed(places));
  const end = toDecimal(x) === x && toDecimal(h) === h ? toDecimal(x + h) : x + h;
  return [xMin, xMax].find((edge) => Math.abs(end - edge) <= 10 ** -places) ?? end;
}

/** The longest formula that still fits in the difference quotient of `compileSecant`: `compile` takes 200 characters. */
export const SECANT_FN_MAX = 192;

/**
 * The secant of y = fn from x to x + h. `compileExact` works out the whole difference quotient, so it knows what rounding
 * leaves of a small difference. Each point has a turn as the known value c, to count the rounding of both.
 */
export function compileSecant(fn: string): (x: number, h: number, xMin: number, xMax: number) => Secant {
  const value = compileExact(fn, ['x']);
  const quotient = compileExact(`((${fn})-c)/h`, ['x', 'c', 'h']);
  return (x, h, xMin, xMax) => {
    if (h === 0) return { x, why: 'samePoint' };
    const end = secondPoint(x, h, xMin, xMax);
    const start = value({ x });
    if (start === undefined) return { x: end, why: 'noStart' };
    if (end < xMin || end > xMax) return { x: end, why: 'outside' };
    const y = value({ x: end });
    if (y === undefined) return { x: end, why: 'noEnd' };
    // With a tiny h a double cannot say where the second point is, and it may even be the first.
    if (Math.abs(end - x - h) >= 5e-4 * Math.abs(h)) return { x: end, why: 'inexact' };
    const slope = quotient({ x: end, c: start, h });
    const back = quotient({ x, c: y, h: -h });
    if (slope === undefined || back === undefined || Math.abs(slope - back) >= 5e-4 * Math.max(1, Math.abs(slope))) return { x: end, why: 'inexact' };
    return { x: end, y, slope: back === 0 ? 0 : slope };
  };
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

/** An arrow between two SVG points, as a shaft that ends inside a filled head, or nothing when they are the same. A short arrow has a smaller head. `wider` adds to the width of the shaft, and to the head around the same tip. */
export function arrowShape([x1, y1]: Pair, [x2, y2]: Pair, wider = 0): { shaft: string; head: string } | undefined {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 0.5) return undefined;
  const whole = 18 + 0.6 * wider;
  const size = Math.min(whole, length);
  const half = (8.1 + 0.8 * wider) / whole;
  const [ux, uy] = [((x2 - x1) / length) * size, ((y2 - y1) / length) * size];
  const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return {
    shaft: `M${p(x1, y1)}L${p(x2 - 0.8 * ux, y2 - 0.8 * uy)}`,
    head: `M${p(x2, y2)}L${p(x2 - ux - half * uy, y2 - uy + half * ux)}L${p(x2 - 0.8 * ux, y2 - 0.8 * uy)}L${p(x2 - ux + half * uy, y2 - uy - half * ux)}Z`,
  };
}

/**
 * The numbers along an axis of `size` SVG units: the multiples of 1, 2 or 5 times a power of ten, and of `grid`, that leave each label
 * the `room` that so many characters need. None when the labels would not differ.
 */
export function axisNumbers(min: number, max: number, size: number, locale: RenderLocale, room: (characters: number) => number, grid = 0): { at: number; text: string }[] {
  // So small that the steps would round to zero.
  if (!(max - min > 1e-300)) return [];
  const slack = (max - min) / 1000;
  for (let i = 3 * Math.floor(Math.log10((max - min) / 50)); ; i++) {
    const step = ([1, 2, 5][((i % 3) + 3) % 3] ?? 1) * 10 ** Math.floor(i / 3);
    // No label fits: then none is made, as that takes time while a slider moves.
    if ((step / (max - min)) * size < room(0)) continue;
    if (grid > 0 && step % grid !== 0) continue;
    const first = Math.ceil((min - slack) / step);
    const numbers = Array.from({ length: Math.floor((max + slack) / step) - first + 1 }, (_, j) => {
      const at = Number(((first + j) * step).toPrecision(12)) + 0;
      return { at, text: formatNumber(at, locale, 0) };
    });
    if ((step / (max - min)) * size < room(Math.max(0, ...numbers.map(({ text }) => text.length)))) continue;
    return new Set(numbers.map(({ text }) => text)).size === numbers.length ? numbers : [];
  }
}

/** Whether the numbers along an axis say where it ends. */
export const tellsEnds = (numbers: readonly { text: string }[], ends: readonly number[], locale: RenderLocale) => ends.every((end, i) => numbers.at(-i)?.text === formatNumber(end, locale));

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
