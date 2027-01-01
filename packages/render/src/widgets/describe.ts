import type { Compiled } from '../expr.js';
import { formatNumber, formatPoint, renderMessages, type RenderLocale } from '../messages.js';
import { applyMatrix, determinant, midpointSum, type Matrix, type Pair, type Secant } from './compute.js';
import { cosineParts, cosineSum, eigen, eigenState, isZero, project, rank, type Eigen } from './linear.js';

/** The current values in words: shown under each widget and, with `sayNumber`, part of the picture's text alternative. */

export function describeTangent(point: Pair, slope: number | undefined, locale: RenderLocale, format = formatNumber): string {
  const m = renderMessages(locale);
  if (!Number.isFinite(point[1])) return m.noValue(format(point[0], locale));
  return slope === undefined ? m.noSlope(formatPoint(point, locale, format)) : m.slope(formatPoint(point, locale, format), format(slope, locale));
}

export function describeSecant(h: number, secant: Secant, locale: RenderLocale, format = formatNumber): string {
  const m = renderMessages(locale);
  const text = 'why' in secant ? m.noSecant[secant.why](format(secant.x, locale)) : m.secantSlope(formatPoint([secant.x, secant.y], locale, format), format(secant.slope, locale));
  return `h = ${format(h, locale, 0)}. ${text}`;
}

/** One line for x and one for each curve; `inside` says whether a value lies in the picture. */
export function describeValues(x: number, curves: readonly { name: string; y: number | undefined }[], inside: (y: number) => boolean, locale: RenderLocale, format = formatNumber): string {
  const m = renderMessages(locale);
  const value = (y: number | undefined) => {
    if (y === undefined) return m.missing;
    const text = format(y, locale, 0);
    return inside(y) ? text : m.outside(text);
  };
  return [`x = ${format(x, locale, 0)}.`, ...curves.map(({ name, y }) => `${name}: ${value(y)}.`)].join('\n');
}

export function describeArea(f: Compiled, from: number, to: number, n: number, locale: RenderLocale, format = formatNumber): string {
  const m = renderMessages(locale);
  const { sum } = midpointSum(f, from, to, n);
  return `${m.area(format(from, locale), format(to, locale), n)} ${Number.isNaN(sum) ? m.noSum : m.sum(format(sum, locale))}`;
}

/** e₁, e₂, then the author's vectors v₁, v₂, …, each with where the matrix sends it. */
export function movedVectors(matrix: Matrix, vectors: readonly Pair[]): { name: string; from: Pair; to: Pair }[] {
  const base: Pair[] = [[1, 0], [0, 1]];
  return [...base, ...vectors].map((from, i) => ({
    name: i < 2 ? `e${'₁₂'[i]}` : `v${'₁₂₃₄'[i - 2]}`,
    from,
    to: applyMatrix(matrix, from),
  }));
}

/** A point, and that it is outside a picture of ±range. */
const seenPoint = (range: number, locale: RenderLocale, format: Format) => (point: readonly number[]) => {
  const text = formatPoint(point, locale, format);
  return point.some((n) => Math.abs(n) > range + 1e-9) ? renderMessages(locale).outside(text) : text;
};

export function describeMatrix(matrix: Matrix, vectors: readonly Pair[], locale: RenderLocale, format = formatNumber, range = Infinity, hidesArea = false): string {
  const point = seenPoint(range, locale, format);
  const moved = movedVectors(matrix, vectors).map(({ name, from, to }) => `${name} = ${formatPoint(from, locale, format)} → ${point(to)}`);
  return `${moved.join(', ')}.${hidesArea ? '' : ` ${renderMessages(locale).determinant(rounded(determinant(matrix), locale, format))}`}`;
}

type Format = typeof formatNumber;

/** `text`, with "≈" when the number `shown` in it is not n itself, apart from rounding errors. */
const near = (text: string, shown: number, n: number) => (Math.abs(shown - n) <= 1e-12 * Math.max(1, Math.abs(n)) ? text : `≈ ${text}`);

/** A number with "≈" when its digits do not hold it exactly, and with as many digits as it takes to read otherwise than `other`. */
function rounded(n: number, locale: RenderLocale, format: Format, other?: number): string {
  const text = (at: number, digits: number) => (digits === 3 ? format(at, locale) : at.toLocaleString(locale, { maximumFractionDigits: digits }));
  let digits = 3;
  while (other !== undefined && digits < 12 && text(n, digits) === text(other, digits)) digits++;
  // `formatNumber` shows three decimals or three digits, whichever says more, and a very small number with one digit more.
  const short = Number(n.toPrecision(Math.abs(n) < 1e-4 ? 4 : 3));
  const decimals = Number(n.toFixed(digits));
  return near(text(n, digits), digits === 3 && Math.abs(short - n) < Math.abs(decimals - n) ? short : decimals, n);
}

/** Whole degrees, but a small angle is never called 0° or 1°, nor one just below 180° a straight one. */
function describeAngle(degrees: number, locale: RenderLocale): string {
  const m = renderMessages(locale);
  if (degrees < 0.1) return m.tinyAngle;
  const shown = degrees < 1 || degrees > 179 ? Math.floor(degrees * 10) / 10 : Math.round(degrees);
  return m.angle(near(shown.toLocaleString(locale), shown, degrees));
}

export function describeEigen(matrix: Matrix, v: Pair, range: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const state = eigenState(matrix, v);
  const points = `v = ${formatPoint(v, locale, format)}, Av = ${seenPoint(range, locale, format)(state.image)}.`;
  if (state.kind === 'zero') return `${m.eigenZero}\n${points}`;
  if (state.kind === 'off') return `${m.eigenOff}\n${points}\n${describeAngle(state.degrees, locale)}`;
  if (state.value === 0) return `${m.eigenKernel}\n${points}`;
  const { value } = state;
  const [own = value, other] = eigen(matrix).values.sort((a, b) => Math.abs(a - value) - Math.abs(b - value));
  const text = rounded(own, locale, format, other);
  return `${m.eigenOn}\n${points}\n${m.eigenValue(`${text.startsWith('≈') ? '' : '= '}${text} · `, text)}`;
}

export function describeEigenLines({ values: [first, second], every }: Eigen, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  if (first === undefined) return m.eigenNone;
  const text = rounded(first, locale, format, second);
  if (every) return m.eigenEvery(text);
  return second === undefined ? m.eigenOne(text) : m.eigenTwo(text, rounded(second, locale, format, first));
}

export function describeCombination([v, w]: readonly [Pair, Pair], [a, b]: Pair, [first, second]: readonly [string, string], range: number, locale: RenderLocale, format: Format = formatNumber, hidesSpan = false): string {
  const m = renderMessages(locale);
  const [av, bw] = [[a * v[0], a * v[1]], [b * w[0], b * w[1]]] as const;
  const point = seenPoint(range, locale, format);
  const span = () => {
    if (rank(v, w) === 0) return m.spanOrigin;
    if (isZero(v)) return m.spanOne('v', 'w');
    if (isZero(w)) return m.spanOne('w', 'v');
    return rank(v, w) === 1 ? m.spanLine : m.spanPlane;
  };
  return `s = ${first}v + ${second}w = ${point(av)} + ${formatPoint(bw, locale, format)} = ${point([av[0] + bw[0], av[1] + bw[1]])}.${hidesSpan ? '' : `\n${span()}`}`;
}

/** The length of Ax for a unit vector x, and whether it is the largest or the smallest there is: a singular value. */
export function describeSingular(matrix: Matrix, x: Pair, [largest = 0, smallest = largest]: readonly number[], range: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const image = applyMatrix(matrix, x);
  const length = Math.hypot(...image);
  const isAt = (value: number) => Math.abs(length - value) <= 1e-9 * Math.max(1, largest);
  const text = rounded(length, locale, format);
  const verdict = isAt(largest) ? (isAt(smallest) ? m.singularEvery : m.singularFirst) : isAt(smallest) ? m.singularSecond : undefined;
  return `|Ax| ${text.startsWith('≈') ? '' : '= '}${text}${verdict === undefined ? '' : ` · ${verdict}`}\nx = ${formatPoint(x, locale, format)}, Ax = ${seenPoint(range, locale, format)(image)}.`;
}

/** The determinant as the change of area. */
export function describeAreaChange(matrix: Matrix, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const det = determinant(matrix);
  const size = rank([matrix[0][0], matrix[1][0]], [matrix[0][1], matrix[1][1]]);
  if (size < 2) return size === 1 ? m.ontoLine : m.ontoOrigin;
  const factor = Math.abs(det);
  return [Math.abs(factor - 1) < 1e-9 ? m.areaSame : m.areaTimes(rounded(factor, locale, format)), ...(det < 0 ? [m.mirrored] : [])].join(' ');
}

export function describeProjection(b: readonly number[], onto: readonly (readonly number[])[], names: { p: string; a: string }, range: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const { basis, p, rest } = project(b, onto);
  const point = (v: readonly number[]) => formatPoint(v, locale, format);
  const kind = basis.length === 2 ? 'plane' : 'line';
  const what = () => {
    if (basis.length === 0) return (onto.length === 1 ? m.noDirection : m.noDirections)(names.p);
    if (isZero(rest)) return m.already[kind](names.p);
    return (isZero(p) ? m.perpendicular : m.closest)[kind](names.p);
  };
  return [
    `b = ${point(b)}, ${names.p} = ${p.length === 2 ? seenPoint(range, locale, format)(p) : point(p)}, b − ${names.p} = ${point(rest)}.`,
    ...(onto.length === 2 && basis.length === 1 ? [m.onlyLine(names.a)] : []),
    what(),
    ...(basis.length === 0 ? [] : [m.distance[kind](rounded(Math.hypot(...rest), locale, format))]),
  ].join('\n');
}

export function describeFourier(values: readonly number[], terms: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const parts = cosineParts(values);
  const distance = Math.max(...values.map((value, k) => Math.abs(value - cosineSum(parts, terms, k))));
  return distance <= 1e-9 * Math.max(1, ...values.map(Math.abs)) ? m.meets : m.misses(format(distance, locale));
}
