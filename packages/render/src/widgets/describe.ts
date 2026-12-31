import type { Compiled } from '../expr.js';
import { formatNumber, formatPoint, renderMessages, type RenderLocale } from '../messages.js';
import { applyMatrix, determinant, midpointSum, type Matrix, type Pair, type Secant } from './compute.js';
import { cosineParts, cosineSum, isZero, project, rank, type Eigen, type EigenState } from './linear.js';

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

export function describeMatrix(matrix: Matrix, vectors: readonly Pair[], locale: RenderLocale, format = formatNumber): string {
  const moved = movedVectors(matrix, vectors).map(({ name, from, to }) => `${name} = ${formatPoint(from, locale, format)} → ${formatPoint(to, locale, format)}`);
  return `${moved.join(', ')}. ${renderMessages(locale).determinant(format(determinant(matrix), locale))}`;
}

type Format = typeof formatNumber;

/** "= 3", or "≈ 1.618" when three decimals do not hold the number exactly. */
const equals = (n: number, locale: RenderLocale, format: Format) => `${Math.abs(n - Number(n.toFixed(3))) < 1e-9 ? '=' : '≈'} ${format(n, locale)}`;

export function describeEigen(state: EigenState, v: Pair, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const points = `v = ${formatPoint(v, locale, format)}, Av = ${formatPoint(state.image, locale, format)}.`;
  if (state.kind === 'zero') return `${m.eigenZero}\n${points}`;
  if (state.kind === 'off') return `${m.eigenOff}\n${points}\n${m.angle(format(state.degrees, locale))}`;
  if (state.value === 0) return `${m.eigenKernel}\n${points}`;
  return `${m.eigenOn}\n${points}\n${m.eigenValue(`${equals(state.value, locale, format)} · `, format(state.value, locale))}`;
}

export function describeEigenLines({ values: [first, second], every }: Eigen, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  if (first === undefined) return m.eigenNone;
  if (every) return m.eigenEvery(format(first, locale));
  return second === undefined ? m.eigenOne(format(first, locale)) : m.eigenTwo(format(first, locale), format(second, locale));
}

export function describeCombination([v, w]: readonly [Pair, Pair], [a, b]: Pair, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const [av, bw] = [[a * v[0], a * v[1]], [b * w[0], b * w[1]]] as const;
  const point = (p: readonly number[]) => formatPoint(p, locale, format);
  const span = () => {
    if (rank(v, w) === 0) return m.spanOrigin;
    if (isZero(v)) return m.spanOne('v', 'w');
    if (isZero(w)) return m.spanOne('w', 'v');
    return rank(v, w) === 1 ? m.spanLine : m.spanPlane;
  };
  return `s = av + bw = ${point(av)} + ${point(bw)} = ${point([av[0] + bw[0], av[1] + bw[1]])}.\n${span()}`;
}

/** The determinant as the change of area. */
export function describeAreaChange(matrix: Matrix, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const det = determinant(matrix);
  const size = rank([matrix[0][0], matrix[1][0]], [matrix[0][1], matrix[1][1]]);
  if (size < 2) return size === 1 ? m.ontoLine : m.ontoOrigin;
  const factor = Math.abs(det);
  return [Math.abs(factor - 1) < 1e-9 ? m.areaSame : m.areaTimes(format(factor, locale)), ...(det < 0 ? [m.mirrored] : [])].join(' ');
}

export function describeProjection(b: readonly number[], onto: readonly (readonly number[])[], locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const { basis, p, rest } = project(b, onto);
  const point = (v: readonly number[]) => formatPoint(v, locale, format);
  const kind = basis.length === 2 ? 'plane' : 'line';
  const what = () => {
    if (basis.length === 0) return m.noDirection;
    if (isZero(rest)) return m.already[kind];
    return isZero(p) ? m.perpendicular[kind] : m.closest[kind];
  };
  return [
    `b = ${point(b)}, p = ${point(p)}, b − p = ${point(rest)}.`,
    ...(onto.length === 2 && basis.length === 1 ? [m.onlyLine] : []),
    what(),
    ...(basis.length === 0 ? [] : [m.distance[kind](format(Math.hypot(...rest), locale))]),
  ].join('\n');
}

export function describeFourier(values: readonly number[], terms: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const parts = cosineParts(values);
  const distance = Math.max(...values.map((value, k) => Math.abs(value - cosineSum(parts, terms, k))));
  return distance <= 1e-9 * Math.max(1, ...values.map(Math.abs)) ? m.meets : m.misses(format(distance, locale));
}
