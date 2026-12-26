/**
 * How the grader reads a typed answer, as LaTeX; or the part it cannot read; or undefined while the text is half-typed,
 * or when it is not certain here how the grader reads it. It never says whether the answer is right.
 */
export type Reading = { latex: string } | { unreadable: string } | undefined;

interface Token {
  kind: 'number' | 'name' | 'function' | 'operator';
  value: string;
  from: number;
  to: number;
}

/** `level`: how tightly it holds together: 1 a sum, 2 a product or a sign, 3 a power, fraction or function, 4 one symbol. */
interface Drawn {
  tex: string;
  level: 1 | 2 | 3 | 4;
}

const FUNCTIONS: Record<string, string> = {
  sin: '\\sin', cos: '\\cos', tan: '\\tan', cot: '\\cot', asin: '\\arcsin', acos: '\\arccos', atan: '\\arctan',
  arcsin: '\\arcsin', arccos: '\\arccos', arctan: '\\arctan', sinh: '\\sinh', cosh: '\\cosh', tanh: '\\tanh',
  exp: 'e', ln: '\\ln', log: '\\ln', lg: '\\lg', sqrt: '\\sqrt', abs: '|',
};
/** The grader's units of two letters or more; one letter reads the same as a variable. */
export const UNITS = ['cm', 'mm', 'km', 'ms', 'min', 'kg', 'kJ', 'kW', 'Pa', 'kPa', 'Hz'];
const LONG_NAMES = ['pi', ...Object.keys(FUNCTIONS)];
// TOKEN, TYPED and SUPERSCRIPT of services/grader/api/grade.py in one: number, name, superscript, π, operator. U+FEFF is a space in JavaScript only.
const TOKEN = /[^\S\ufeff]*(?:(\d+(?:\.\d*|,\d+(?![.,]?\d))?(?:[eE][-−+]?\d+)?|\.\d+)|([A-Za-z]+(?![A-Za-z\d]))|([²³]+(?!\s*(?:\^|\*\*)))|(π)|(\*\*|[-−+*·×/^(),]))/y;
const UNREADABLE = /[^\S\ufeff]*(\\?\p{L}+\d*|[^])/uy;
const OPERATORS: Record<string, string> = { '−': '-', '·': '*', '×': '*' };
// shortcut: a longer or deeper answer gets no preview, because the grader and KaTeX both stop at some depth; raise them if real answers need it.
const MAX_LENGTH = 400;
const MAX_DEPTH = 20;

class Stop extends Error {
  constructor(readonly reading: Reading) {
    super();
  }
}

function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  // Per open bracket: whether a comma separates there, as in log(8, 2).
  const separates = [false];
  let unit = false;
  let pos = 0;
  while (pos < text.length) {
    TOKEN.lastIndex = pos;
    const [all = '', number, name, power, pi, operator] = TOKEN.exec(text) ?? [];
    const symbol = number ?? name ?? power ?? pi ?? operator ?? '';
    const from = pos + all.length - symbol.length;
    const add = (kind: Token['kind'], value: string, to = from + symbol.length) => {
      tokens.push({ kind, value, from, to });
      pos = to;
    };
    if (name !== undefined && tokens.length > 0 && UNITS.includes(name)) {
      unit = true;
      add('name', name);
      continue;
    }
    if (all === '' || (name !== undefined && name.length > 1 && !LONG_NAMES.includes(name))) {
      // "sq" at the end can still become sqrt.
      if (name !== undefined && from + name.length === text.length && LONG_NAMES.some((n) => n.startsWith(name))) throw new Stop(undefined);
      UNREADABLE.lastIndex = pos;
      throw new Stop({ unreadable: UNREADABLE.exec(text)?.[1] ?? text });
    }
    if (number !== undefined) {
      const comma = separates.at(-1) ? number.indexOf(',') : -1;
      const value = comma < 0 ? number.replace(',', '.').replace('−', '-') : number.slice(0, comma);
      if (/^0+[1-9]\d*$/.test(value)) throw new Stop({ unreadable: value });
      add('number', value, from + (comma < 0 ? number : value).length);
    } else if (name !== undefined) {
      add(name in FUNCTIONS ? 'function' : 'name', name);
    } else if (power !== undefined) {
      add('operator', '^');
      add('number', power.replaceAll('²', '2').replaceAll('³', '3'));
    } else if (pi !== undefined) {
      add('name', 'pi');
    } else {
      if (symbol === '(') separates.push(['log', 'ln'].includes(tokens.at(-1)?.value ?? ''));
      else if (symbol === ')' && separates.length > 1) separates.pop();
      else if (symbol === ',' && !separates.at(-1)) throw new Stop({ unreadable: ',' });
      add('operator', OPERATORS[symbol] ?? symbol);
    }
  }
  // Only the grader knows whether the question has a unit: then "500 cm" is read.
  if (unit) throw new Stop(undefined);
  return tokens;
}

const inBrackets = (tex: string) => `\\left(${tex}\\right)`;
const signed = ({ tex }: Drawn) => /^[-+]/.test(tex);

function number(value: string): Drawn {
  const [digits = '', exponent] = value.toLowerCase().split('e');
  const tex = digits.replace(/^0+(?=\d)|\.$/g, '').replace(/^\./, '0.');
  return exponent === undefined ? { tex, level: 4 } : { tex: `${tex} \\cdot 10^{${Number(exponent)}}`, level: 2 };
}

function product(left: Drawn, right: Drawn): Drawn {
  const a = left.level < 2 ? inBrackets(left.tex) : left.tex;
  const b = right.level < 2 || signed(right) ? inBrackets(right.tex) : right.tex;
  // Only a number stands directly before what it multiplies: a dot shows that x(x+1) is a product, and that 1/2x is not 1/(2x).
  return { tex: /^[-+]?[\d.]+$/.test(a) && !/^(?:\d|\\frac)/.test(b) ? `${a} ${b}` : `${a} \\cdot ${b}`, level: 2 };
}

function applied(name: string, [argument, base]: Drawn[]): Drawn {
  const tex = argument?.tex ?? '';
  if (base !== undefined) return { tex: `\\log_{${base.tex}}${inBrackets(tex)}`, level: 3 };
  if (name === 'sqrt') return { tex: `\\sqrt{${tex}}`, level: 3 };
  if (name === 'exp') return { tex: `e^{${tex}}`, level: 3 };
  if (name === 'abs') return { tex: `\\left|${tex}\\right|`, level: 4 };
  return { tex: `${FUNCTIONS[name]}${inBrackets(tex)}`, level: 3 };
}

/**
 * The rules of `parse` in services/grader/api/grade.py, which reads with SymPy: a missing `*` counts as a typed one, powers bind
 * from the right, and a function without brackets takes the whole product after it.
 */
export function readTyped(text: string): Reading {
  let tokens: Token[] = [];
  let at = 0;
  let depth = 0;
  // Inside the argument of a function without brackets, as in "sin 2x".
  let bare = false;

  const is = (...operators: string[]) => tokens[at]?.kind === 'operator' && operators.includes(tokens[at]?.value ?? '');
  const take = (): Token => {
    const token = tokens[at];
    if (token === undefined) throw new Stop(undefined);
    at += 1;
    return token;
  };
  const unreadable = (from: Token, to = from) => new Stop({ unreadable: text.slice(from.from, to.to) });

  function deeper<T>(inBareArgument: boolean, read: () => T): T {
    if (depth >= MAX_DEPTH) throw new Stop(undefined);
    const outer = bare;
    depth += 1;
    bare = inBareArgument;
    const result = read();
    bare = outer;
    depth -= 1;
    return result;
  }

  function sum(): Drawn {
    let left = term();
    while (is('+', '-')) {
      const { value } = take();
      const right = term();
      left = { tex: `${left.tex} ${value} ${right.level < 2 || signed(right) ? inBrackets(right.tex) : right.tex}`, level: 1 };
    }
    return left;
  }

  function term(): Drawn {
    let left = factor();
    for (;;) {
      if (is('/') && !bare) {
        const slash = take();
        if (is('/')) throw unreadable(slash, take());
        left = { tex: `\\frac{${left.tex}}{${factor().tex}}`, level: 3 };
      } else if (is('*')) {
        take();
        left = product(left, factor());
      } else if (tokens[at] !== undefined && (tokens[at]?.kind !== 'operator' || is('('))) {
        left = product(left, factor());
      } else {
        return left;
      }
    }
  }

  function factor(): Drawn {
    // SymPy closes the bracket that it adds after "sin" too early here.
    if (bare && is('(', '-', '+')) throw new Stop(undefined);
    if (is('-', '+')) {
      const { value } = take();
      const operand = deeper(false, factor);
      return { tex: `${value}${operand.level < 2 || signed(operand) ? inBrackets(operand.tex) : operand.tex}`, level: 2 };
    }
    const base = atom();
    if (bare && is('**')) throw new Stop(undefined);
    if (!is('^', '**')) return base;
    take();
    const exponent = deeper(bare, factor);
    return { tex: `${base.level < 4 ? inBrackets(base.tex) : base.tex}^{${exponent.tex}}`, level: 3 };
  }

  function atom(): Drawn {
    const token = take();
    if (token.kind === 'number') return number(token.value);
    if (token.kind === 'name') return { tex: token.value === 'pi' ? '\\pi' : token.value, level: 4 };
    if (token.kind === 'function') return application(token);
    if (token.value !== '(') throw unreadable(token);
    return group(token, 1)[0] as Drawn;
  }

  function application(name: Token): Drawn {
    if (is('(')) return applied(name.value, group(take(), name.value === 'log' || name.value === 'ln' ? 2 : 1));
    // sin**2 x is read, sin^2 x is not.
    if (is(')')) throw unreadable(name, take());
    if (is('**') || (bare && tokens[at]?.kind === 'operator' && !is('^'))) throw new Stop(undefined);
    if (tokens[at]?.kind === 'operator') {
      const operator = take();
      throw unreadable(name, operator.value === '^' ? take() : operator);
    }
    const argument = deeper(true, term);
    // Of two such functions in a row, SymPy closes only the last one before the text goes on.
    if (bare && tokens[at] !== undefined && !is(')')) throw new Stop(undefined);
    return applied(name.value, [argument]);
  }

  function group(open: Token, most: number): Drawn[] {
    const items: Drawn[] = [];
    do {
      if (is(')')) throw items.length === 0 ? unreadable(open, take()) : new Stop(undefined);
      items.push(deeper(false, sum));
      if (is(',') && items.length === most) throw unreadable(take());
    } while (is(',') && take());
    take();
    return items;
  }

  try {
    if (text.length > MAX_LENGTH) return undefined;
    tokens = tokensOf(text.replace(/[^\S\ufeff]+$/, ''));
    const { tex } = sum();
    if (tokens[at] !== undefined) throw unreadable(take());
    return { latex: tex };
  } catch (error) {
    if (error instanceof Stop) return error.reading;
    throw error;
  }
}
