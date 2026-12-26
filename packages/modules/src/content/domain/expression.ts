import { add, asGrader, CONSTANTS, divide, fromLiteral, FUNCTIONS, multiply, negate, power as raise, type Num } from './number.js';

/**
 * The expressions of a question with variables: its answer key and the `{{...}}` parts of its texts. The syntax is the
 * strict part of what the SymPy grader reads (services/grader), so a key means the same in both: `*` is always written,
 * a decimal has a point, and `^` binds to the right and tighter than a minus sign. Parsed here, never `eval`.
 */
export type NumValues = ReadonlyMap<string, Num>;
type Node = (values: NumValues) => Num | undefined;

export interface Expression {
  /** The variables and free symbols it uses. */
  names: ReadonlySet<string>;
  /** Undefined where the expression, or any part of it, has no certain finite real value. */
  evaluate: Node;
}

export const isReservedName = (name: string): boolean => CONSTANTS.has(name) || FUNCTIONS.has(name);

/** Bounds the recursion, and a filled-in key stays below the grader's 2 KB. */
const MAX_LENGTH = 200;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)|([A-Za-z]+)|(\*\*|[-+*/^(),]))/y;

/** Parses `source`; throws on a syntax error or a name that `allowed` refuses. `floats` reads decimals as the SymPy grader does. */
export function parseExpression(source: string, allowed: (name: string) => boolean, floats = false): Expression {
  if (source.length > MAX_LENGTH) throw new Error(`An expression has at most ${MAX_LENGTH} characters`);
  const text = source.trimEnd();
  const tokens: { kind: 'number' | 'name' | 'operator'; text: string }[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) throw new Error(`Cannot read "${text.slice(at).trim()}"`);
    const [, number, name, operator] = match;
    tokens.push(number ? { kind: 'number', text: number } : name ? { kind: 'name', text: name } : { kind: 'operator', text: operator as string });
  }

  const names = new Set<string>();
  let next = 0;
  const take = (...operators: string[]): string | undefined => {
    const token = tokens[next];
    if (token?.kind !== 'operator' || !operators.includes(token.text)) return undefined;
    next += 1;
    return token.text;
  };
  const expect = (operator: string) => {
    if (!take(operator)) throw new Error(`Expected "${operator}"${tokens[next] ? ` before "${tokens[next]?.text}"` : ' at the end'}`);
  };

  const sum = (): Node => {
    let left = product();
    for (let op = take('+', '-'); op; op = take('+', '-')) {
      const [a, b] = [left, product()];
      left = op === '+' ? (v) => add(a(v), b(v)) : (v) => add(a(v), negate(b(v)));
    }
    return left;
  };
  const product = (): Node => {
    let left = signed();
    for (let op = take('*', '/'); op; op = take('*', '/')) {
      const [a, b] = [left, signed()];
      left = op === '*' ? (v) => multiply(a(v), b(v)) : (v) => divide(a(v), b(v));
    }
    return left;
  };
  const signed = (): Node => {
    const op = take('+', '-');
    if (!op) return power();
    const value = signed();
    return op === '-' ? (v) => negate(value(v)) : value;
  };
  const power = (): Node => {
    const base = atom();
    if (!take('^', '**')) return base;
    const exponent = signed();
    return (v) => raise(base(v), exponent(v));
  };
  const atom = (): Node => {
    if (take('(')) {
      const inner = sum();
      expect(')');
      return inner;
    }
    const token = tokens[next];
    if (!token || token.kind === 'operator') throw new Error(token ? `Unexpected "${token.text}"` : 'The expression is not complete');
    next += 1;
    if (token.kind === 'number') {
      const literal = fromLiteral(token.text);
      const value = literal && floats ? asGrader(literal) : literal;
      return () => value;
    }
    const constant = CONSTANTS.get(token.text);
    if (constant !== undefined) return () => constant;
    const fn = FUNCTIONS.get(token.text);
    if (fn) {
      expect('(');
      const argument = sum();
      // As in the grader, only log and ln take a base: log(8, 2).
      const base = (token.text === 'log' || token.text === 'ln') && take(',') ? sum() : undefined;
      expect(')');
      const value = (of: Node): Node => (v) => {
        const x = of(v);
        return x && fn(x);
      };
      return base ? (v) => divide(value(argument)(v), value(base)(v)) : value(argument);
    }
    if (!allowed(token.text)) throw new Error(`Unknown name "${token.text}"`);
    names.add(token.text);
    return (v) => v.get(token.text);
  };

  const evaluate = sum();
  if (next < tokens.length) throw new Error(`Expected an operator before "${tokens[next]?.text}"`);
  return { names, evaluate };
}

/** `source` with each variable replaced by its value in brackets, for the SymPy grader: `a*x` with a = -3 is `(-3)*x`. */
export const substitute = (source: string, values: ReadonlyMap<string, number>): string =>
  source.replace(/\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|[A-Za-z]+/g, (token) => (values.has(token) ? `(${values.get(token)})` : token));
