/**
 * A small arithmetic language for widget formulas, e.g. `a*sin(x)^2 + 1`. Authors cannot supply script and the CSP
 * forbids `eval`, so formulas compile to closures. Supports + - * / ^, unary minus, parentheses, the functions below,
 * `pi` and `e`, and only the variable names the widget declares.
 */
export type Compiled = (vars: Readonly<Record<string, number>>) => number;

export class ExprError extends Error {
  override readonly name = 'ExprError';
}

const FUNCTIONS: Record<string, (x: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, floor: Math.floor, ceil: Math.ceil,
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(.))/gy;
const MAX_LENGTH = 200;

export function compile(source: string, variables: readonly string[]): Compiled {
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
  function sum(): Compiled {
    let left = product();
    while (peek() === '+' || peek() === '-') {
      const op = take(), l = left, r = product();
      left = op === '+' ? (v) => l(v) + r(v) : (v) => l(v) - r(v);
    }
    return left;
  }
  function product(): Compiled {
    let left = unary();
    while (peek() === '*' || peek() === '/') {
      const op = take(), l = left, r = unary();
      left = op === '*' ? (v) => l(v) * r(v) : (v) => l(v) / r(v);
    }
    return left;
  }
  function unary(): Compiled {
    if (peek() === '-') {
      take();
      const inner = unary();
      return (v) => -inner(v);
    }
    const base = atom();
    if (peek() !== '^') return base;
    take();
    const exponent = unary();
    return (v) => base(v) ** exponent(v);
  }
  function atom(): Compiled {
    const t = take();
    if (t === '(') {
      const inner = sum();
      take(')');
      return inner;
    }
    if (/^[\d.]/.test(t)) {
      const n = Number(t);
      return () => n;
    }
    const fn = Object.hasOwn(FUNCTIONS, t) ? FUNCTIONS[t] : undefined;
    if (fn) {
      take('(');
      const arg = sum();
      take(')');
      return (v) => fn(arg(v));
    }
    const constant = Object.hasOwn(CONSTANTS, t) ? CONSTANTS[t] : undefined;
    if (constant !== undefined) return () => constant;
    if (variables.includes(t)) return (v) => v[t] ?? NaN;
    throw new ExprError(`unknown name ${t}`);
  }

  const result = sum();
  if (i !== tokens.length) throw new ExprError('unexpected input');
  return result;
}
