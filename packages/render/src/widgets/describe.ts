import { kindOf } from './orbit.js';
import type { Compiled } from '../expr.js';
import { formatNumber, formatPoint, renderMessages, type RenderLocale } from '../messages.js';
import { applyMatrix, determinant, midpointSum, type Matrix, type Pair, type Secant } from './compute.js';
import { isShown, nameOf, type Colour } from './colour.js';
import type { Fraction, Rows } from './rows.js';
import { common } from './space.js';
import { addedTerms, bestLine, groupsOf, objective, onLine, sumOfSquares, variance } from './data.js';
import { cosineParts, cosineSum, dot, eigen, eigenState, isZero, project, rank, type Eigen } from './linear.js';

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
export function movedVectors(matrix: Matrix, vectors: readonly Pair[], basis?: readonly [Pair, Pair], names?: readonly string[]): { name: string; from: Pair; to: Pair }[] {
  if (basis) return basis.map((from, i) => ({ name: `v${digits(i + 1)}`, from, to: applyMatrix(matrix, from) }));
  const base: Pair[] = [[1, 0], [0, 1]];
  return [...base, ...vectors].map((from, i) => ({
    name: i < 2 ? `e${'₁₂'[i]}` : (names?.[i - 2] ?? `v${'₁₂₃₄'[i - 2]}`),
    from,
    to: applyMatrix(matrix, from),
  }));
}

/** A number as an index: F₀, v₁₂. */
export const digits = (n: number) => String(n).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'.charAt(Number(d)));

/** A point, and that it is outside a picture of ±range. */
const seenPoint = (range: number, locale: RenderLocale, format: Format) => (point: readonly number[]) => {
  const text = formatPoint(point, locale, format);
  return point.some((n) => Math.abs(n) > range + 1e-9) ? renderMessages(locale).outside(text) : text;
};

export function describeMatrix(matrix: Matrix, vectors: readonly Pair[], locale: RenderLocale, format = formatNumber, range = Infinity, hidesArea = false, basis?: readonly [Pair, Pair], names?: readonly string[]): string {
  const point = seenPoint(range, locale, format);
  const moved = movedVectors(matrix, vectors, basis, names).map(({ name, from, to }) => `${name} = ${formatPoint(from, locale, format)} → ${point(to)}`);
  return `${moved.join(', ')}.${hidesArea ? '' : ` ${renderMessages(locale).determinant(rounded(determinant(matrix), locale, format))}`}`;
}

/** The columns of a matrix as the two vectors of a parallelogram, and its determinant. */
export function describeColumns([[a, b], [c, d]]: Matrix, locale: RenderLocale, format = formatNumber): string {
  const column = (i: number, v: Pair) => `v${digits(i)} ${equals(...v)} ${formatPoint(v, locale, format)}`;
  return `${column(1, [a, c])}, ${column(2, [b, d])}.\n${renderMessages(locale).determinant(rounded(determinant([[a, b], [c, d]]), locale, format))}`;
}

type Format = typeof formatNumber;

/** Whether the number that is shown is n itself, apart from rounding errors. */
const holds = (shown: number, n: number) => Math.abs(shown - n) <= 1e-12 * Math.max(1, Math.abs(n));

/** "=", or "≈" when the digits that `formatNumber` shows do not hold every one of the numbers. */
export const equals = (...numbers: readonly number[]) =>
  numbers.every((n) => {
    const size = Math.abs(n);
    const whole = size < 1e-4 || size >= 1e6 ? [n.toPrecision(4)] : [n.toPrecision(3), n.toFixed(3)];
    return whole.some((shown) => holds(Number(shown), n));
  })
    ? '='
    : '≈';

/** `text`, with "≈" when it does not hold n. */
const near = (text: string, shown: number, n: number) => (holds(shown, n) ? text : `≈ ${text}`);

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
  if (degrees > 179.9) return m.straightAngle;
  const shown = degrees < 1 || degrees > 179 ? Math.floor(degrees * 10) / 10 : Math.round(degrees);
  return m.angle(near(shown.toLocaleString(locale), shown, degrees));
}

/** `comesClose`: v is a step of the power method, which comes ever closer to an eigenvector and never is one. */
export function describeEigen(matrix: Matrix, v: Pair, range: number, locale: RenderLocale, format: Format = formatNumber, comesClose = false): string {
  const m = renderMessages(locale);
  const state = eigenState(matrix, v, comesClose);
  // Where the computer can no longer tell v from an eigenvector, its digits are not exact either.
  const same = (point: Pair) => (comesClose && rank(v, state.image) === 1 ? '≈' : equals(...point));
  const points = `v ${same(v)} ${formatPoint(v, locale, format)}, Av ${same(state.image)} ${seenPoint(range, locale, format)(state.image)}.`;
  if (state.kind === 'zero') return `${m.eigenZero}\n${points}`;
  if (state.kind === 'off') return `${state.degrees < 0.1 || state.degrees > 179.9 ? m.eigenNear : m.eigenOff}\n${points}\n${describeAngle(state.degrees, locale)}`;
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
  const sum = [av[0] + bw[0], av[1] + bw[1]];
  return `s = ${first}v + ${second}w ${equals(...av, ...bw)} ${point(av)} + ${point(bw)} ${equals(...av, ...bw, ...sum)} ${point(sum)}.${hidesSpan ? '' : `\n${span()}`}`;
}

/** The length of Ax for a unit vector x, and whether it is the largest or the smallest there is: a singular value. */
export function describeSingular(matrix: Matrix, x: Pair, [largest = 0, smallest = largest]: readonly number[], range: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const image = applyMatrix(matrix, x);
  const length = Math.hypot(...image);
  const isAt = (value: number) => Math.abs(length - value) <= 1e-9 * Math.max(1, largest);
  const text = rounded(length, locale, format);
  const verdict = isAt(largest) ? (isAt(smallest) ? m.singularEvery : m.singularFirst) : isAt(smallest) ? m.singularSecond : undefined;
  return `|Ax| ${text.startsWith('≈') ? '' : '= '}${text}${verdict === undefined ? '' : ` · ${verdict}`}\nx ${equals(...x)} ${formatPoint(x, locale, format)}, Ax ${equals(...image)} ${seenPoint(range, locale, format)(image)}.`;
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
    `b ${equals(...b)} ${point(b)}, ${names.p} ${equals(...p)} ${p.length === 2 ? seenPoint(range, locale, format)(p) : point(p)}, b − ${names.p} ${equals(...rest)} ${point(rest)}.`,
    ...(onto.length === 2 && basis.length === 1 ? [m.onlyLine(names.a)] : []),
    what(),
    ...(basis.length === 0 ? [] : [m.distance[kind](rounded(Math.hypot(...rest), locale, format))]),
  ].join('\n');
}

export function describeFourier(values: readonly number[], terms: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const parts = cosineParts(values);
  const distance = Math.max(...values.map((value, k) => Math.abs(value - cosineSum(parts, terms, k))));
  return distance <= 1e-9 * Math.max(1, ...values.map(Math.abs)) ? m.meets : m.misses(rounded(distance, locale, format));
}

/** The text that takes the most room, of those a figure can show. */
export const longest = (texts: readonly string[]) => texts.reduce((one, other) => (other.length > one.length ? other : one), '');

/** det(A − λI), and what it means for the plane. */
export function describeShift(matrix: Matrix, lambda: number, locale: RenderLocale, format: Format = formatNumber): string {
  const shifted: Matrix = [[matrix[0][0] - lambda, matrix[0][1]], [matrix[1][0], matrix[1][1] - lambda]];
  const isZeroed = rank([shifted[0][0], shifted[1][0]], [shifted[0][1], shifted[1][1]]) < 2;
  const det = isZeroed ? 0 : determinant(shifted);
  return `λ ${equals(lambda)} ${format(lambda, locale)}, det(A − λI) ${equals(det)} ${format(det, locale)}.\n${isZeroed ? `${renderMessages(locale).isEigenvalue}\n` : ''}${describeAreaChange(shifted, locale, format)}`;
}

/** x after k steps, and where the system goes: with a `third` coordinate, in the basis of the eigenvectors. */
export function describeOrbit(matrix: Matrix, third: number | undefined, x: readonly number[], k: number, range: number, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const kind = kindOf(matrix);
  const isIn = kind === 'attractor' || kind === 'spiralAttractor';
  const what = third === undefined ? m.orbitKind[kind] : isIn && Math.abs(third) > 1 ? m.orbitToAxis : '';
  return `x${digits(k)} ${equals(...x)} ${third === undefined ? seenPoint(range, locale, format)(x) : formatPoint(x, locale, format)}${what === '' ? '' : `\n${what}`}`;
}

/** What each place has after k steps, and whether the next step still changes it. */
export function describeNetwork(names: readonly string[], now: readonly number[], next: readonly number[], k: number, locale: RenderLocale, format: Format = formatNumber): string {
  // An amount that is nothing beside the others, but not exactly 0.
  const isTiny = (n: number) => n !== 0 && n < 0.001 * Math.min(1, Math.max(...now));
  const total = now.reduce((sum, n) => sum + n, 0);
  const rests = now.every((n, i) => Math.abs(n - (next[i] ?? 0)) < 0.0005 * total);
  return `k = ${k}\n${now.map((n, i) => `${names[i] ?? ''}:\u00a0${equals(n) === '=' && !isTiny(n) ? '' : '≈\u00a0'}${format(isTiny(n) ? 0 : n, locale)}`).join(' · ')}${rests ? `\n${renderMessages(locale).networkRests}` : ''}`;
}

/** A fraction as plain text: 3/10. */
export const fractionText = ([n, d]: Fraction, locale: RenderLocale, format: Format = formatNumber) => (d === 1 ? format(n, locale) : `${format(n, locale)}/${format(d, locale)}`);

/** English numbers have a hyphen, which looks wrong beside the minus of a sum. */
const oneMinus = (text: string) => text.replaceAll('-', '−');

/** x + 2y − z, from the coefficients in words without their signs. */
function sumText(terms: readonly { size: number; text: string; name: string }[]): string {
  const shown = terms.filter(({ size }) => size !== 0);
  const text = shown.map(({ size, text, name }, i) => `${size < 0 ? (i === 0 ? '−' : ' − ') : i === 0 ? '' : ' + '}${text === '1' ? '' : text}${text.includes('/') ? '·' : ''}${name}`).join('');
  return text === '' ? '0' : text;
}

/** The rows as equations in `names`, or without names only for a screen reader, and the pivot positions when they are marked. */
export function describeRows(rows: Rows, names: readonly string[] | undefined, right: number, pivots: readonly [number, number][], isSaid: boolean, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const number = (n: Fraction) => fractionText(n, locale, format);
  const lines = names
    ? rows.map((row) => `${sumText(row.slice(0, -right).map((n, j) => ({ size: n[0], text: number([Math.abs(n[0]), n[1]]), name: names[j] ?? '' })))} = ${row.slice(-right).map(number).join(', ')}`)
    : isSaid ? rows.map((row, i) => m.rowSaid(i + 1, row.map(number).join(locale === 'sv' ? '; ' : ', '))) : [];
  return oneMinus([...lines, ...(pivots.length === 0 ? [] : [m.rowsPivots(pivots.map(([i, j]) => m.rowsPivot(i + 1, j + 1)).join(', '))])].join('\n'));
}

interface InSpace {
  /** How far the picture goes: a shared point beyond it is not drawn. */
  range?: number;
  vectors: readonly { name: string; at: readonly number[] }[];
  all: readonly { name: string; at: readonly number[] }[];
  weights: readonly number[] | undefined;
  sum: string;
  hideSpan: boolean;
  /** The dimension of the orthogonal complement, when it is drawn. */
  complement?: number | undefined;
  planes: readonly { name: string; equation: readonly number[] }[];
}

/** The vectors, their combination and what they span, or the planes and what they share. */
export function describeSpace({ vectors, all, weights, sum, hideSpan, complement, planes, range = Infinity }: InSpace, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const point = (v: readonly number[]) => formatPoint(v, locale, format);
  const total = (weights ?? []).reduce<number[]>((sum, c, i) => sum.map((n, j) => n + c * (all[i]?.at[j] ?? 0)), [0, 0, 0]);
  const terms = (sizes: readonly number[], names: readonly string[]) => sumText(sizes.map((size, i) => ({ size, text: format(Math.abs(size), locale), name: names[i] ?? '' })));
  const isSeen = (at: readonly number[]) => at.every((n) => Math.abs(n) <= range);
  const shared = common(planes.map(({ equation: [a = 0, b = 0, c = 0, d = 0] }) => ({ n: [a, b, c], d })));
  return oneMinus([
    ...(vectors.length === 0 ? [] : [`${vectors.map(({ name, at }) => `${name} ${equals(...at)} ${point(at)}`).join(', ')}.`]),
    ...(weights && weights.some((c) => c !== 0) ? [`${sum} ${equals(...weights)} ${terms(weights, all.map(({ name }) => name))} ${equals(...total)} ${point(total)}.`] : []),
    ...(vectors.length === 0 || hideSpan ? [] : [m.spans[project([0, 0, 0], vectors.map(({ at }) => at)).basis.length] ?? '']),
    ...(complement === undefined ? [] : [m.complementOf[complement] ?? '']),
    ...planes.map(({ name, equation }) => `${name}: ${terms(equation.slice(0, 3), ['x', 'y', 'z'])} ${equals(...equation)} ${format(equation[3] ?? 0, locale)}`),
    ...(planes.length < 2 ? [] : [shared.kind === 'point' ? `${m.sharing.point(`${equals(...shared.at) === '=' ? '' : '≈ '}${point(shared.at)}`)}${isSeen(shared.at) ? '' : ` ${m.sharing.outside}`}` : m.sharing[shared.kind]]),
  ].join('\n'));
}

export const describePose = (feet: Pair, head: Pair, locale: RenderLocale, format: Format = formatNumber): string => {
  const point = (at: Pair) => `${equals(...at) === '=' ? '' : '≈ '}${formatPoint(at, locale, format)}`;
  return renderMessages(locale).poseParts(point(feet), point(head));
};

/** The dot product of two vectors in the plane, and the angle between them. */
export function describeDot(v: { name: string; at: readonly number[] }, w: { name: string; at: readonly number[] }, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const product = dot(v.at, w.at);
  const sizes = Math.hypot(...v.at) * Math.hypot(...w.at);
  const isRight = Math.abs(product) <= 1e-9 * sizes;
  const n = isRight ? 0 : product;
  return [
    `${[v, w].map(({ name, at }) => `${name} ${equals(...at)} ${formatPoint(at, locale, format)}`).join(', ')}.`,
    `${v.name} · ${w.name} ${equals(n)} ${format(n, locale)}`,
    ...(isRight ? [m.orthogonal] : Math.abs((v.at[0] ?? 0) * (w.at[1] ?? 0) - (v.at[1] ?? 0) * (w.at[0] ?? 0)) <= 1e-9 * sizes ? [m.angle(`${product > 0 ? 0 : 180}`)] : [describeAngle((Math.acos(Math.max(-1, Math.min(1, product / sizes))) * 180) / Math.PI, locale)]),
  ].join('\n');
}
export const roomForDot = (a: string, b: string, locale: RenderLocale) => describeDot({ name: a, at: [WIDE, WIDE] }, { name: b, at: [WIDE, WIDE - 1] }, locale);

interface InData {
  kind: 'clusters' | 'line' | 'direction';
  points: readonly Pair[];
  centers: readonly Pair[];
  isJoined: boolean;
  line: Pair;
  degrees: number;
}

/** The clusters and their objective, the sum of squares of a line, or the variance along a direction. */
export function describeData({ kind, points, centers, isJoined, line, degrees }: InData, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  if (kind === 'clusters') {
    const groups = groupsOf(points, centers);
    const at = `${centers.map((c, i) => `c${digits(i + 1)} ${equals(...c)} ${formatPoint(c, locale, format)}`).join(', ')}.`;
    const members = centers.map((_, i) => `C${digits(i + 1)}: ${points.flatMap((_, j) => (groups[j] === i ? [`v${digits(j + 1)}`] : [])).join(', ') || '–'}`).join(' · ');
    return isJoined ? `${at}\n${m.clusters(members, rounded(objective(points, centers), locale, format))}` : at;
  }
  if (kind === 'line') {
    const [sum, best] = [sumOfSquares(points, line), bestLine(points)];
    const isBest = best !== undefined && sum - sumOfSquares(points, best) < 1e-9 * Math.max(1, sum);
    return `b ${equals(line[0])} ${format(line[0], locale)}, m ${equals(line[1])} ${format(line[1], locale)}.\n${m.squares(rounded(sum, locale, format))}${isBest ? `\n${m.fewestSquares}` : ''}`;
  }
  const [total, along] = [variance(points), variance(onLine(points, degrees))];
  const share = (100 * along) / total;
  const shown = Number(share.toFixed(1));
  const across = total - along;
  return `${m.varianceAlong(degrees, rounded(along, locale, format), rounded(across, locale, format))}\n${m.varianceTotal(rounded(total, locale, format), near(format(shown, locale), shown, share))}`;
}
export const roomForData = (kind: InData['kind'], points: readonly Pair[], count: number, locale: RenderLocale) => {
  const m = renderMessages(locale);
  const n = `≈ ${formatNumber(-WIDE, locale)}`;
  if (kind === 'line') return `b ≈ ${formatNumber(WIDE, locale)}, m ≈ ${formatNumber(WIDE, locale)}.\n${m.squares(n)}\n${m.fewestSquares}`;
  if (kind === 'direction') return `${m.varianceAlong(180, n, n)}\n${m.varianceTotal(n, `≈ ${formatNumber(88.8, locale)}`)}`;
  return describeData({ kind, points, centers: Array.from({ length: count }, (_, i): Pair => [WIDE, WIDE - i]), isJoined: true, line: [0, 0], degrees: 0 }, locale);
};

/** The sum of the first k terms, and how much is still missing; for a screen reader also its rows. */
export function describeRank(terms: Parameters<typeof addedTerms>[0], k: number, isSaid: boolean, locale: RenderLocale, format: Format = formatNumber): string {
  const m = renderMessages(locale);
  const [sum, whole] = [addedTerms(terms, k), addedTerms(terms, terms.values.length)];
  const missing = Math.max(...whole.flatMap((row, i) => row.map((n, j) => Math.abs(n - (sum[i]?.[j] ?? 0)))));
  const name = `A${digits(k)}`;
  const parts = terms.values.slice(0, k).map((_, i) => `σ${digits(i + 1)}u${digits(i + 1)}v${digits(i + 1)}ᵀ`);
  return [
    `${name} = ${parts.join(' + ') || '0'}`,
    missing < 1e-9 * (terms.values[0] ?? 1) ? m.rankDone : m.rankMissing(rounded(missing, locale, format)),
    ...(isSaid ? sum.map((row, i) => m.rowSaid(i + 1, row.map((n) => format(n, locale)).join(locale === 'sv' ? '; ' : ', '))) : []),
  ].join('\n');
}

/** The coordinates of a colour in each of the models, with one decimal. */
export function describeColour(models: readonly ('rgb' | 'ycbcr')[], at: { rgb: Colour; ycbcr: Colour }, locale: RenderLocale, format: Format = formatNumber): string {
  const names = { rgb: '(R, G, B)', ycbcr: '(Y, Cb, Cr)' };
  const lines = models.map((model) => {
    const shown = at[model].map((n) => Math.round(n * 10) / 10 + 0);
    return `${locale === 'sv' ? names[model].replaceAll(',', ';') : names[model]} ${at[model].every((n, i) => Math.abs(n - (shown[i] ?? 0)) < 1e-9) ? '=' : '≈'} ${formatPoint(shown, locale, format)}`;
  });
  return [...lines, `${renderMessages(locale).colourName(nameOf(at.rgb))}`, ...(isShown(at.rgb) ? [] : [renderMessages(locale).colourOutside])].join('\n');
}

/** A number that takes as much room as most. */
export const WIDE = -8.888;

/** For each widget the longest text that its values can become, nearly: never shown, but the box keeps room for it. The vectors of a projection have a number too many, as a shorter text can break into more lines. */
export const roomFor = {
  shift(locale: RenderLocale): string {
    const m = renderMessages(locale);
    const n = formatNumber(WIDE, locale);
    return `λ ≈ ${n}, det(A − λI) ≈ ${n}.\n${m.isEigenvalue}\n${longest([m.ontoLine, `${m.areaTimes(`≈ ${n}`)} ${m.mirrored}`])}`;
  },
  eigen(locale: RenderLocale): string {
    const m = renderMessages(locale);
    const [n, point] = [formatNumber(WIDE, locale), formatPoint([WIDE, WIDE], locale)];
    return `✓ ${m.eigenOn}\nv ≈ ${point}, Av ≈ ${m.outside(point)}.\n${m.eigenValue(`≈ ${n} · `, `≈ ${n}`)}`;
  },
  singular(locale: RenderLocale): string {
    const m = renderMessages(locale);
    const point = formatPoint([WIDE, WIDE], locale);
    return `|Ax| ≈ ${formatNumber(-WIDE, locale)} · ${longest([m.singularFirst, m.singularSecond])}\nx ≈ ${point}, Ax ≈ ${m.outside(point)}.`;
  },
  combination(vectors: readonly [Pair, Pair], isFixed: boolean, limit: number, names: readonly [string, string], range: number, locale: RenderLocale, hidesSpan: boolean): string {
    const far = range - 0.1;
    return longest(
      [-1, 1].flatMap((a) => [-1, 1].map((b) => describeCombination(isFixed ? vectors : [[-far, far - 0.1], [-far, -far]], [a * (limit - 0.1), b * (limit - 0.1)], names, range, locale, formatNumber, hidesSpan))),
    );
  },
  projection(size: number, isLine: boolean, names: { p: string; a: string }, locale: RenderLocale): string {
    const m = renderMessages(locale);
    const pointOf = (size: number) => formatPoint(Array<number>(size).fill(11 * WIDE), locale);
    const point = pointOf(size);
    const kind = isLine ? 'line' : 'plane';
    return [
      `b ≈ ${point}, ${names.p} ≈ ${size === 2 ? m.outside(point) : point}, b − ${names.p} ≈ ${pointOf(size + 1)}.`,
      longest([m.closest[kind](names.p), m.already[kind](names.p), m.perpendicular[kind](names.p)]),
      m.distance[kind](`≈ ${formatNumber(-11 * WIDE, locale)}`),
    ].join('\n');
  },
  orbit(size: number, locale: RenderLocale): string {
    const m = renderMessages(locale);
    return `x₈₈ ≈ ${m.outside(formatPoint(Array<number>(size).fill(10 * WIDE), locale))}\n${size === 2 ? longest(Object.values(m.orbitKind)) : m.orbitToAxis}`;
  },
  tangent(hasSecant: boolean, locale: RenderLocale): string {
    const m = renderMessages(locale);
    const [n, point] = [formatNumber(WIDE, locale), formatPoint([WIDE, WIDE], locale)];
    return [m.slope(point, n), ...(hasSecant ? [`h = ${n}. ${longest([m.secantSlope(point, n), m.noSecant.inexact(), m.noSecant.outside(n), m.noSecant.noEnd(n)])}`] : [])].join('\n');
  },
  values(names: readonly string[], locale: RenderLocale): string {
    const n = formatNumber(WIDE, locale);
    return [`x = ${n}.`, ...names.map((name) => `${name}: ${renderMessages(locale).outside(n)}.`)].join('\n');
  },
  area(locale: RenderLocale): string {
    const m = renderMessages(locale);
    const n = formatNumber(WIDE, locale);
    return `${m.area(n, n, 100)} ${m.sum(n)}`;
  },
  fourier(locale: RenderLocale): string {
    const m = renderMessages(locale);
    return longest([m.meets, m.misses(`≈ ${formatNumber(-11 * WIDE, locale)}`)]);
  },
};
