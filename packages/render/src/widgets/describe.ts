import type { Compiled } from '../expr.js';
import { formatNumber, formatPoint, renderMessages, type RenderLocale } from '../messages.js';
import { applyMatrix, determinant, midpointSum, type Matrix, type Pair, type Secant } from './compute.js';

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
