/**
 * A small arithmetic language for widget formulas, e.g. `a*sin(x)^2 + 1`. Authors cannot supply script and the CSP
 * forbids `eval`, so formulas compile to closures. Supports + - * / ^, unary minus, parentheses, the functions below,
 * `pi` and `e`, and only the variable names the widget declares.
 */
export type Compiled = (vars: Readonly<Record<string, number>>) => number;

export class ExprError extends Error {
  override readonly name = 'ExprError';
}

const FUNCTIONS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, cot: (x: number) => Math.cos(x) / Math.sin(x),
  asin: Math.asin, acos: Math.acos, atan: Math.atan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, lg: Math.log10, floor: Math.floor, ceil: Math.ceil,
} satisfies Record<string, (x: number) => number>;
type FunctionName = keyof typeof FUNCTIONS;
const isFunction = (name: string): name is FunctionName => Object.hasOwn(FUNCTIONS, name);
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(.))/gy;
const MAX_LENGTH = 200;

/** What a formula is built from: `F` is the closure that one part of it compiles to. */
interface Algebra<F> {
  number: (n: number) => F;
  variable: (name: string) => F;
  negate: (a: F) => F;
  operators: Record<'+' | '-' | '*' | '/' | '^', (a: F, b: F) => F>;
  call: (name: FunctionName, a: F) => F;
}

const NUMBERS: Algebra<Compiled> = {
  number: (n) => () => n,
  variable: (name) => (v) => v[name] ?? NaN,
  negate: (a) => (v) => -a(v),
  operators: {
    '+': (a, b) => (v) => a(v) + b(v),
    '-': (a, b) => (v) => a(v) - b(v),
    '*': (a, b) => (v) => a(v) * b(v),
    '/': (a, b) => (v) => a(v) / b(v),
    '^': (a, b) => (v) => a(v) ** b(v),
  },
  call: (name, a) => {
    const fn = FUNCTIONS[name];
    return (v) => fn(a(v));
  },
};

export const compile = (source: string, variables: readonly string[]): Compiled => parse(source, variables, NUMBERS);

function parse<F>(source: string, variables: readonly string[], { number, variable, negate, operators, call }: Algebra<F>): F {
  if (source.length > MAX_LENGTH) throw new ExprError('too long');
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(source); m !== null && m[0] !== ''; m = TOKEN.exec(source)) tokens.push(m[1] ?? m[2] ?? m[3] ?? '');
  if (tokens.join('').length !== source.replace(/\s/g, '').length) throw new ExprError('unexpected character');
  let i = 0;
  const peek = () => tokens[i];
  const take = (expected?: string) => {
    const t = tokens[i++];
    if (t === undefined || (expected !== undefined && t !== expected)) throw new ExprError(`expected ${expected ?? 'a term'}`);
    return t;
  };

  // sum := product (('+'|'-') product)*; product := unary (('*'|'/') unary)*; unary := '-' unary | power;
  // power := atom ('^' unary)?, so 2^-1 works and -x^2 is -(x^2).
  function sum(): F {
    let left = product();
    for (let op = peek(); op === '+' || op === '-'; op = peek()) {
      take();
      left = operators[op](left, product());
    }
    return left;
  }
  function product(): F {
    let left = unary();
    for (let op = peek(); op === '*' || op === '/'; op = peek()) {
      take();
      left = operators[op](left, unary());
    }
    return left;
  }
  function unary(): F {
    if (peek() === '-') {
      take();
      return negate(unary());
    }
    const base = atom();
    if (peek() !== '^') return base;
    take();
    return operators['^'](base, unary());
  }
  function atom(): F {
    const t = take();
    if (t === '(') {
      const inner = sum();
      take(')');
      return inner;
    }
    if (/^[\d.]/.test(t)) return number(Number(t));
    if (isFunction(t)) {
      take('(');
      const arg = sum();
      take(')');
      return call(t, arg);
    }
    const constant = Object.hasOwn(CONSTANTS, t) ? CONSTANTS[t] : undefined;
    if (constant !== undefined) return number(constant);
    if (variables.includes(t)) return variable(t);
    throw new ExprError(`unknown name ${t}`);
  }

  const result = sum();
  if (i !== tokens.length) throw new ExprError('unexpected input');
  return result;
}

/** A value that is at most `error` away from `value`. A whole number without rounding has the error 0. */
interface Bounded {
  value: number;
  error: number;
  /** A number as it is written, x included, and not the result of a step. */
  isWritten?: true;
}
/** Undefined where the formula has no value, also when a later step would hide that, as in atan(1/x) at 0. */
type Bounds = (vars: Readonly<Record<string, number>>) => Bounded | undefined;

/** A result rounded to a double: a few units in the last place more, for functions that Math does not round exactly. */
const rounded = (value: number, error: number): Bounded | undefined => {
  const total = error + 4 * Number.EPSILON * Math.abs(value) + Number.MIN_VALUE;
  return Number.isFinite(value) && Number.isFinite(total) ? { value, error: total } : undefined;
};
const exact = (value: number): Bounded => ({ value, error: 0 });
const isWhole = (a: Bounded) => a.error === 0 && Number.isSafeInteger(a.value);
const wholeOr = (value: number, error: number, a: Bounded, b: Bounded) => (isWhole(a) && isWhole(b) && Number.isSafeInteger(value) ? exact(value) : rounded(value, error));
const furthest = (a: Bounded) => Math.abs(a.value) + a.error;
const isZero = (a: Bounded) => Math.abs(a.value) <= a.error;

/** A decimal as the author or the slider gives it: 0.5 is exact and 0.1 is not. */
const decimal = (n: number): Bounded | undefined => {
  if (Number.isSafeInteger(n * 2 ** 20)) return exact(n);
  const a = rounded(n, 0);
  return a && { ...a, isWritten: true };
};

/** Two numbers written the same are equal, so x-0.7 is exactly 0 at 0.7. A fifth root would make a rounding error there too large. */
const add = (a: Bounded, b: Bounded) => (a.isWritten && b.isWritten && a.value === -b.value ? exact(0) : wholeOr(a.value + b.value, a.error + b.error, a, b));
const negative = (a: Bounded): Bounded => ({ ...a, value: -a.value });

/** Values are shown with three decimals, so a larger error leaves nothing to state. */
const SHOWN = 5e-4;

/** The whole number that `a` is within its error, if there is one. */
const wholeNumber = (a: Bounded) => (a.error < SHOWN && Math.abs(a.value - Math.round(a.value)) <= a.error ? Math.round(a.value) : undefined);
const stepped = (step: (x: number) => number) => (a: Bounded) => {
  const value = wholeNumber(a) ?? (step(a.value - a.error) === step(a.value + a.error) ? step(a.value) : undefined);
  return value === undefined ? undefined : exact(value);
};

function divide(a: Bounded, b: Bounded): Bounded | undefined {
  if (isZero(b)) return undefined;
  const value = a.value / b.value;
  return wholeOr(value, (a.error + Math.abs(value) * b.error) / (Math.abs(b.value) - b.error), a, b);
}

function power(a: Bounded, b: Bounded): Bounded | undefined {
  const n = wholeNumber(b);
  const size = Math.abs(a.value);
  if (n !== undefined) {
    if (n === 0) return exact(1);
    if (n < 0 && isZero(a)) return undefined;
    // The mean value theorem: |n| times the largest |a|^(n-1) within the error of a.
    return wholeOr(a.value ** n, a.error === 0 ? 0 : Math.abs(n) * a.error * (n < 0 ? size - a.error : size + a.error) ** (n - 1), a, n < 0 ? { value: n, error: 1 } : exact(n));
  }
  if (isZero(a)) return b.value > 0 ? { value: 0, error: furthest(a) ** b.value } : undefined;
  if (a.value < 0) return undefined;
  const value = a.value ** b.value;
  return rounded(value, value * (Math.abs(b.value) * (a.error / (size - a.error)) + Math.abs(Math.log(size)) * b.error));
}

/** x^2-0.49 is 0 at 0.7, although the double nearest to 0.7 gives a little less. The root of what is lost there is the error. */
function root(a: Bounded): Bounded | undefined {
  if (isZero(a)) return { value: 0, error: Math.sqrt(furthest(a)) };
  if (a.value < 0) return undefined;
  const value = Math.sqrt(a.value);
  return isWhole(a) && Number.isInteger(value) ? exact(value) : rounded(value, a.error / Math.sqrt(a.value - a.error));
}

const logarithm = (log: (x: number) => number, base: number) => (a: Bounded) =>
  a.value <= a.error ? undefined : rounded(log(a.value), a.error / (a.value - a.error) / Math.log(base));

const arc = (f: (x: number) => number) => (a: Bounded) => {
  const inside = 1 - Math.abs(a.value);
  if (Math.abs(inside) <= a.error) return rounded(f(Math.sign(a.value)), a.error === 0 ? 0 : Math.acos(Math.max(-1, 1 - Math.abs(inside) - a.error)));
  return inside < 0 ? undefined : rounded(f(a.value), a.error / Math.sqrt(inside - a.error));
};

/** tan and cot: `under` is the cosine or sine below the fraction line. */
const quotient = (f: (x: number) => number, under: (x: number) => number) => (a: Bounded) => {
  const distance = Math.abs(under(a.value)) - a.error;
  return distance <= 0 ? undefined : rounded(f(a.value), a.error / distance ** 2);
};

const smooth = (f: (x: number) => number, steepest: (a: Bounded) => number) => (a: Bounded) => rounded(f(a.value), a.error === 0 ? 0 : a.error * steepest(a));
const nearest = (a: Bounded) => Math.max(0, Math.abs(a.value) - a.error);
const arctan = smooth(Math.atan, (a) => 1 / (1 + nearest(a) ** 2));
const lg = logarithm(Math.log10, 10);

const BOUNDED_FUNCTIONS: Record<FunctionName, (a: Bounded) => Bounded | undefined> = {
  sin: smooth(Math.sin, (a) => Math.abs(Math.cos(a.value)) + a.error),
  cos: smooth(Math.cos, (a) => Math.abs(Math.sin(a.value)) + a.error),
  tan: quotient(Math.tan, Math.cos),
  cot: quotient((x) => Math.cos(x) / Math.sin(x), Math.sin),
  asin: arc(Math.asin), acos: arc(Math.acos), atan: arctan, arcsin: arc(Math.asin), arccos: arc(Math.acos), arctan,
  sinh: smooth(Math.sinh, (a) => Math.cosh(furthest(a))),
  cosh: smooth(Math.cosh, (a) => Math.sinh(furthest(a))),
  tanh: smooth(Math.tanh, (a) => 1 / Math.cosh(nearest(a)) ** 2),
  sqrt: root,
  abs: (a) => ({ value: Math.abs(a.value), error: a.error }),
  exp: smooth(Math.exp, (a) => Math.exp(a.value + a.error)),
  ln: logarithm(Math.log, Math.E), log: lg, lg,
  floor: stepped(Math.floor), ceil: stepped(Math.ceil),
};

const both = (f: (a: Bounded, b: Bounded) => Bounded | undefined) => (left: Bounds, right: Bounds): Bounds => (v) => {
  const a = left(v), b = right(v);
  return a && b && f(a, b);
};
const BOUNDS: Algebra<Bounds> = {
  number: (n) => () => decimal(n),
  variable: (name) => (v) => decimal(v[name] ?? NaN),
  negate: (inner) => (v) => {
    const a = inner(v);
    return a && negative(a);
  },
  operators: {
    '+': both(add),
    '-': both((a, b) => add(a, negative(b))),
    '*': both((a, b) => wholeOr(a.value * b.value, furthest(a) * b.error + furthest(b) * a.error, a, b)),
    '/': both(divide),
    '^': both(power),
  },
  call: (name, inner) => (v) => {
    const a = inner(v);
    return a && BOUNDED_FUNCTIONS[name](a);
  },
};

/**
 * Like `compile`, for a value that is stated in words: undefined where the formula has no value or where rounding leaves
 * less than the three decimals that are shown, and no more digits than rounding leaves. It takes the numbers as the
 * decimals they are written as, so (x-0.7)/(x^2-0.49) has no value at 0.7.
 */
export function compileExact(source: string, variables: readonly string[]): (vars: Readonly<Record<string, number>>) => number | undefined {
  const bounds = parse(source, variables, BOUNDS);
  return (vars) => {
    const result = bounds(vars);
    if (result === undefined || result.error >= SHOWN * Math.max(1, Math.abs(result.value))) return undefined;
    if (result.error === 0) return result.value;
    if (isZero(result)) return 0;
    return Number(result.value.toPrecision(Math.min(17, Math.max(1, Math.floor(Math.log10(Math.abs(result.value) / result.error))))));
  };
}
