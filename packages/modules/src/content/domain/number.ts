/**
 * Arithmetic for the keys and texts of questions with variables. Fractions of integers are calculated exactly. A root,
 * logarithm or other irrational value is a float with a bound on its error, so that a denominator which may be 0 counts as 0.
 * `undefined` is a value that does not exist, or that this cannot decide; every operation passes it on.
 */
export type Num = { n: bigint; d: bigint } | { value: number; error: number };
type Result = Num | undefined;

/** Below it a float loses its digits, down to 0. Part of every error, so that multiplying it up again does not hide that. */
const SMALLEST = 2 ** -1022;
const EPSILON = 4 * Number.EPSILON;
/** Below the largest float, so both parts of a fraction convert to one. */
const LIMIT = 2n ** 1000n;
const LIMIT_BITS = 1000;

const fraction = (n: bigint, d: bigint): Result => {
  if (d === 0n) return undefined;
  if (d < 0n) return fraction(-n, -d);
  return n > LIMIT || n < -LIMIT || d > LIMIT ? undefined : { n, d };
};
const approximate = (value: number, error: number): Result => (Number.isFinite(value) && Number.isFinite(error) ? { value, error: error + SMALLEST } : undefined);

/** A number with at most six decimals, exactly. */
export const fromNumber = (value: number): Num => (Number.isInteger(value) ? { n: BigInt(value), d: 1n } : { n: BigInt(Math.round(value * 1e6)), d: 1_000_000n });

/** A literal such as `2.5` or `1.5e-3`. */
export function fromLiteral(text: string): Result {
  const [digits = '', exponent = '0'] = text.toLowerCase().split('e');
  const [whole = '', decimals = ''] = digits.split('.');
  const power = Number(exponent) - decimals.length;
  if (Math.abs(power) > 300) return undefined;
  const n = BigInt(whole + decimals);
  return power < 0 ? fraction(n, 10n ** BigInt(-power)) : fraction(n * 10n ** BigInt(power), 1n);
}

/** As the SymPy grader holds a number: integers exactly, decimals as a float. */
export const asGrader = (x: Num): Num => ('n' in x && x.n % x.d === 0n ? x : toFloat(x));

export function toFloat(x: Num): { value: number; error: number } {
  if (!('n' in x)) return x;
  const value = Number(x.n) / Number(x.d);
  return { value, error: EPSILON * Math.abs(value) };
}

export const negate = (x: Result): Result => x && ('n' in x ? { n: -x.n, d: x.d } : { value: -x.value, error: x.error });

export function add(x: Result, y: Result): Result {
  if (!x || !y) return undefined;
  if ('n' in x && 'n' in y) return x.d === y.d ? fraction(x.n + y.n, x.d) : fraction(x.n * y.d + y.n * x.d, x.d * y.d);
  const [a, b] = [toFloat(x), toFloat(y)];
  const value = a.value + b.value;
  return approximate(value, a.error + b.error + EPSILON * Math.abs(value));
}

export function multiply(x: Result, y: Result): Result {
  if (!x || !y) return undefined;
  if ('n' in x && 'n' in y) return fraction(x.n * y.n, x.d * y.d);
  const [a, b] = [toFloat(x), toFloat(y)];
  const value = a.value * b.value;
  return approximate(value, Math.abs(a.value) * b.error + Math.abs(b.value) * a.error + a.error * b.error + EPSILON * Math.abs(value));
}

export function divide(x: Result, y: Result): Result {
  if (!x || !y) return undefined;
  if ('n' in x && 'n' in y) return fraction(x.n * y.d, x.d * y.n);
  const [a, b] = [toFloat(x), toFloat(y)];
  const margin = Math.abs(b.value) - b.error;
  if (margin <= 0) return undefined;
  const value = a.value / b.value;
  return approximate(value, (a.error + Math.abs(value) * b.error) / margin + EPSILON * Math.abs(value));
}

/** The value, and how far it moves when the arguments move within their error. */
function spread(value: number, corners: number[]): Result {
  return approximate(value, corners.reduce((max, corner) => Math.max(max, Math.abs(corner - value)), 0) + 2 * EPSILON * Math.abs(value));
}

export function power(x: Result, y: Result): Result {
  if (!x || !y) return undefined;
  const whole = 'n' in y && y.n % y.d === 0n ? y.n / y.d : undefined;
  if (whole !== undefined && 'n' in x) {
    const size = whole < 0n ? -whole : whole;
    if (x.n === 0n && whole < 0n) return undefined;
    const bits = 4 * Math.max(x.n.toString(16).length, x.d.toString(16).length);
    if (Number(size) * bits > 4 * LIMIT_BITS) return undefined;
    const [n, d] = [x.n ** size, x.d ** size];
    return whole < 0n ? fraction(d, n) : fraction(n, d);
  }
  const [a, b] = [toFloat(x), toFloat(y)];
  if (whole === undefined && a.value < 0) return undefined;
  // A base that may be 0 has no certain value under a negative or fractional exponent.
  if (a.error > 0 && a.error >= Math.abs(a.value) && !(whole !== undefined && whole > 0n)) return undefined;
  const at = (dx: number, dy: number) => (a.value + dx * a.error) ** (b.value + dy * (whole === undefined ? b.error : 0));
  return spread(at(0, 0), [at(-1, -1), at(-1, 1), at(1, -1), at(1, 1)]);
}

/** For a function that rises or falls all the way, or has its one turning point at 0. */
const through = (fn: (x: number) => number) => (x: Num): Result => {
  // An exact argument such as 0 or 1 may be on the edge of the domain, so it is not moved.
  const { value, error } = toFloat(x);
  const exact = 'n' in x && Number.isSafeInteger(value);
  return spread(fn(value), exact ? [] : [fn(value - error), fn(value + error)]);
};
const wave = (fn: (x: number) => number) => (x: Num): Result => {
  const { value, error } = toFloat(x);
  return approximate(fn(value), error + EPSILON);
};
const sin = wave(Math.sin);
const cos = wave(Math.cos);

export const FUNCTIONS: ReadonlyMap<string, (x: Num) => Result> = new Map<string, (x: Num) => Result>([
  ['sin', sin], ['cos', cos], ['tan', (x) => divide(sin(x), cos(x))], ['cot', (x) => divide(cos(x), sin(x))],
  ['asin', through(Math.asin)], ['acos', through(Math.acos)], ['atan', through(Math.atan)],
  ['arcsin', through(Math.asin)], ['arccos', through(Math.acos)], ['arctan', through(Math.atan)],
  ['sinh', through(Math.sinh)], ['cosh', through(Math.cosh)], ['tanh', through(Math.tanh)],
  ['exp', through(Math.exp)], ['log', through(Math.log)], ['ln', through(Math.log)], ['lg', through(Math.log10)], ['sqrt', through(Math.sqrt)],
  ['abs', (x) => ('n' in x ? { n: x.n < 0n ? -x.n : x.n, d: x.d } : { value: Math.abs(x.value), error: x.error })],
]);
export const CONSTANTS: ReadonlyMap<string, Num> = new Map([
  ['pi', { value: Math.PI, error: Number.EPSILON }],
  ['e', { value: Math.E, error: Number.EPSILON }],
]);

/**
 * The number as text with at most six decimals, or undefined when that is further than `tolerance` from the true value.
 * With tolerance 0 the text is exact.
 */
export function decimal(x: Num, tolerance: number): string | undefined {
  if ('n' in x && (x.n * 1_000_000n) % x.d === 0n) {
    const scaled = (x.n * 1_000_000n) / x.d;
    const digits = (scaled < 0n ? -scaled : scaled).toString().padStart(7, '0');
    return `${scaled < 0n ? '-' : ''}${digits.slice(0, -6)}.${digits.slice(-6)}`.replace(/\.?0+$/, '');
  }
  const { value, error } = toFloat(x);
  const short = Number(value.toFixed(6));
  // `short + 0` turns -0 into 0.
  return Math.abs(short - value) + error <= tolerance && Math.abs(short) < 1e15 ? String(short + 0) : undefined;
}
