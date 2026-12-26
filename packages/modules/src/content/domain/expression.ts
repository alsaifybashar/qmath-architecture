/**
 * The expressions of a question with variables: its answer key and the `{{...}}` parts of its texts. The syntax is the
 * strict part of what the SymPy grader reads (services/grader), so a key means the same in both: `*` is always written,
 * a decimal has a point, and `^` binds to the right and tighter than a minus sign. Parsed here, never `eval`.
 */
type Values = ReadonlyMap<string, number>;
type Node = (values: Values) => number;

export interface Expression {
  /** The variables and free symbols it uses. */
  names: ReadonlySet<string>;
  /** Throws where the expression, or any part of it, has no finite real value. */
  evaluate: Node;
}

/** Rounding noise such as 0.1 + 0.2 - 0.3 or sin(pi) is 0, so that dividing by it is undefined. */
const settle = (value: number, scale: number) => (Math.abs(value) < 1e-13 * scale ? 0 : value);

const CONSTANTS: Values = new Map([['pi', Math.PI], ['e', Math.E]]);
const FUNCTIONS: ReadonlyMap<string, (x: number) => number> = new Map([
  ['sin', (x) => settle(Math.sin(x), 1)],
  ['cos', (x) => settle(Math.cos(x), 1)],
  ['tan', (x) => settle(Math.sin(x), 1) / settle(Math.cos(x), 1)],
  ['asin', Math.asin], ['acos', Math.acos], ['atan', Math.atan],
  ['sinh', Math.sinh], ['cosh', Math.cosh], ['tanh', Math.tanh],
  ['exp', Math.exp], ['log', Math.log], ['ln', Math.log], ['sqrt', Math.sqrt], ['abs', Math.abs],
]);

export const isReservedName = (name: string): boolean => CONSTANTS.has(name) || FUNCTIONS.has(name);

/** Bounds the recursion, and a filled-in key stays below the grader's 2 KB. */
const MAX_LENGTH = 200;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)|([A-Za-z]+)|(\*\*|[-+*/^(),]))/y;

const finite = (node: Node): Node => (values) => {
  const value = node(values);
  if (!Number.isFinite(value)) throw new Error('Undefined');
  return value;
};

/** Parses `source`; throws on a syntax error or a name that `allowed` refuses. */
export function parseExpression(source: string, allowed: (name: string) => boolean): Expression {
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
      const [a, b, sign] = [left, product(), op === '+' ? 1 : -1];
      left = finite((v) => {
        const [x, y] = [a(v), b(v)];
        return settle(x + sign * y, Math.max(Math.abs(x), Math.abs(y)));
      });
    }
    return left;
  };
  const product = (): Node => {
    let left = signed();
    for (let op = take('*', '/'); op; op = take('*', '/')) {
      const [a, b] = [left, signed()];
      left = finite(op === '*' ? (v) => a(v) * b(v) : (v) => a(v) / b(v));
    }
    return left;
  };
  const signed = (): Node => {
    const op = take('+', '-');
    if (!op) return power();
    const value = signed();
    return op === '-' ? (v) => -value(v) : value;
  };
  const power = (): Node => {
    const base = atom();
    if (!take('^', '**')) return base;
    const exponent = signed();
    return finite((v) => base(v) ** exponent(v));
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
      const value = Number(token.text);
      return finite(() => value);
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
      const value = finite((v) => fn(argument(v)));
      return base ? finite((v) => value(v) / Math.log(base(v))) : value;
    }
    if (!allowed(token.text)) throw new Error(`Unknown name "${token.text}"`);
    names.add(token.text);
    return (v) => v.get(token.text) as number;
  };

  const evaluate = sum();
  if (next < tokens.length) throw new Error(`Expected an operator before "${tokens[next]?.text}"`);
  return { names, evaluate };
}

/** `source` with each variable replaced by its value in brackets, for the SymPy grader: `a*x` with a = -3 is `(-3)*x`. */
export const substitute = (source: string, values: Values): string =>
  source.replace(/\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|[A-Za-z]+/g, (token) => (values.has(token) ? `(${values.get(token)})` : token));
