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

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const digitsOf = (superscript: string) => superscript.replace(/./g, (sign) => String(SUPERSCRIPTS.indexOf(sign)));
/** Functions whose sin^2(x) can only mean sin(x)^2. */
const SQUARED = Object.keys(FUNCTIONS).filter((name) => !['exp', 'sqrt', 'abs'].includes(name));
/** The names that LaTeX has as commands, such as \sin. */
const COMMANDS = Object.keys(FUNCTIONS).filter((name) => !['asin', 'acos', 'atan', 'sqrt', 'abs'].includes(name));

// Far above the 2 KB of the server, which counts the converted text and refuses more.
const MAX_CONVERTED = 8000;

/** Why a text is kept as it is typed. */
class Kept extends Error {
  constructor(readonly hint?: 'twoWays' | 'halfTyped') {
    super();
  }
}
const twoWays = () => new Kept('twoWays');

/**
 * What the grader gets for a typed answer: its own language, where the student wrote LaTeX, √2, sin^2(x) or x⁴. A text without
 * these is unchanged. So is one that can be read in two ways, such as √2x, and the grader and `readTyped` then refuse it: a wrong
 * reading is worse than none. An unknown part such as \alpha stays in the result, so that `readTyped` names it.
 */
export function toGraderText(text: string): string {
  try {
    return converted(text);
  } catch (error) {
    if (error instanceof Kept) return text;
    throw error;
  }
}

/** What to tell a student about a text that cannot be read: use brackets, write arcsin for \sin^{-1}, or nothing yet. */
export function hintFor(text: string): 'twoWays' | 'halfTyped' | 'sin' | 'cos' | 'tan' | undefined {
  const braces = text.replace(/\\[{}]/g, '');
  if (braces.split('{').length > braces.split('}').length || /√\s*$/.test(text)) return 'halfTyped';
  const inverse = /(?:^|[^A-Za-z])(sin|cos|tan)\s*(?:\^\s*[{(]?\s*[-−]\s*1(?!\d)|⁻¹)/.exec(text)?.[1];
  if (inverse) return inverse as 'sin' | 'cos' | 'tan';
  try {
    converted(text);
  } catch (error) {
    if (error instanceof Kept) return error.hint;
    throw error;
  }
  return undefined;
}

function converted(text: string): string {
  if (text.length > MAX_CONVERTED) throw new Kept();
  const once = convert(text);
  // An exam shows the converted text after a reload, and it must not become another answer then.
  if (once !== text && convert(once) !== once) throw new Kept();
  return once;
}

function convert(text: string): string {
  const inDollars = /^\s*(\$\$?)([^$]+)\1\s*$/.exec(text)?.[2];
  return inDollars === undefined && !/[\\{}]/.test(text) ? fromPlain(text) : fromLatex(inDollars ?? text);
}

const PLAIN_POWER = new RegExp(`^(${SQUARED.join('|')})\\s*(?:\\^\\s*([1-9]\\d*)|([${SUPERSCRIPTS}]+))\\s*\\(`);
const PLAIN_ROOT = /^√\s*(?:\(|(\d+(?:[.,]\d+)?|π|pi|[A-Za-z])(?=\s*(?:$|[-−+·×/),;|]|\*(?!\*))))/;
const PLAIN_SUPERSCRIPT = new RegExp(`^[⁺⁻${SUPERSCRIPTS}]+`);
const AFTER_SUPERSCRIPT = new RegExp(`[${SUPERSCRIPTS}]\\s*$`);
const PLAIN_TOKEN = /^(?:(\s+)|(\d+(?:[.,]\d+)?|[A-Za-z]+|π)|\*\*|[^])/;
const POWER_NEXT = new RegExp(`^\\s*(?:\\^|\\*\\*|[${SUPERSCRIPTS}])`);

/** Where the bracket that opens at `open` closes, or the end of a half-typed text. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && (depth -= 1) === 0) return i;
  }
  return text.length;
}

function fromPlain(text: string, depth = 0): string {
  if (!/[√⁰¹⁴-⁹]|[\^²³]\s*\d*\s*\(/.test(text)) return text;
  if (depth > MAX_DEPTH) throw new Kept();
  let out = '';
  let at = 0;
  // Since the last + or -: whether something was rewritten, and whether the grader reads the rest in one of two ways, as 1/2x and sin x cos x.
  let rewritten = false;
  let unclear = false;
  // After a function without brackets, after a / and in an exponent without brackets; and whether a factor has followed the last operator.
  let bare = false;
  let slash = false;
  let exponent = false;
  let started = false;

  const check = () => {
    if (rewritten && unclear) throw twoWays();
  };
  const factor = () => {
    unclear ||= slash && started;
    started = true;
    check();
  };
  const rewrittenFactor = () => {
    if (bare || (exponent && started)) throw twoWays();
    rewritten = true;
    factor();
  };
  /** The digits of a power, apart from what follows them. */
  const power = (digits: string) => {
    const next = text.slice(at);
    // "x⁴5" is 5x⁴ or x^45.
    if (POWER_NEXT.test(next) || /^\s*\d|^[.,]\d/.test(next)) throw twoWays();
    return `^${digits}${/^[A-Za-z]/.test(next) ? ' ' : ''}`;
  };
  const group = (open: number) => {
    const close = closing(text, open);
    at = Math.min(close + 1, text.length);
    return `(${fromPlain(text.slice(open + 1, close), depth + 1)}${text.slice(close, at)}`;
  };

  while (at < text.length) {
    const rest = text.slice(at);
    const [called, name, digits, superscript = ''] = PLAIN_POWER.exec(rest) ?? [];
    const [root, radicand] = PLAIN_ROOT.exec(rest) ?? [];
    const raised = PLAIN_SUPERSCRIPT.exec(rest)?.[0];
    if (called !== undefined) {
      rewrittenFactor();
      const argument = group(at + called.length - 1);
      out += `${name}${argument}${power(digits ?? digitsOf(superscript))}`;
    } else if (rest.startsWith('√')) {
      // "³√2" is a cube root, and "x³√2" can be one. In "log(√2,5)" the comma can separate.
      if (root === undefined || AFTER_SUPERSCRIPT.test(text.slice(0, at)) || (depth > 0 && radicand?.includes(','))) throw twoWays();
      rewrittenFactor();
      if (/[A-Za-z]$/.test(out)) out += ' ';
      if (radicand === undefined) {
        out += `sqrt${group(at + root.length - 1)}`;
        if (POWER_NEXT.test(text.slice(at))) throw twoWays();
      } else {
        out += `sqrt(${radicand})`;
        at += root.length;
      }
    } else if (raised !== undefined && /[^²³]/.test(raised)) {
      if (!started || /[⁺⁻]/.test(raised)) throw new Kept();
      rewritten = true;
      check();
      at += raised.length;
      out += power(digitsOf(raised));
    } else if (rest.startsWith('(')) {
      const before = /(?:^|[^A-Za-z])([A-Za-z]+)\s*$/.exec(text.slice(0, at))?.[1];
      const from = at;
      const inside = group(at);
      rewritten ||= inside !== text.slice(from, at);
      if (before === undefined || !(before in FUNCTIONS)) factor();
      // The bracket ends the exponent of e^(2x)√x.
      if (/(?:\^|\*\*)\s*$/.test(text.slice(0, from))) exponent = false;
      check();
      out += inside;
    } else {
      const [token = '', space, value] = PLAIN_TOKEN.exec(rest) ?? [];
      at += token.length;
      out += token;
      if (space !== undefined) {
        // "x^2 √3" is no root in the exponent.
        if (started) exponent = false;
      } else if (value !== undefined) {
        factor();
        if (value in FUNCTIONS) {
          unclear ||= bare;
          bare ||= !/^\s*\(/.test(text.slice(at));
        }
      } else if (token === '^' || token === '**') {
        exponent = true;
        started = false;
      } else if (token === '/') {
        unclear ||= bare;
        slash = true;
        exponent = started = false;
      } else if (/^[*·×]/.test(token)) {
        slash = exponent = started = false;
      } else if (raised === undefined && (started || !/^[-−+]/.test(token))) {
        rewritten = unclear = bare = slash = exponent = started = false;
      }
      check();
    }
  }
  return out;
}

/** A part of the result. `level` as in `Drawn`; `unknown`: the grader cannot read it. */
interface Written {
  text: string;
  level: 1 | 2 | 3 | 4;
  unknown?: boolean;
}

const LATEX_TIMES = /^\s*(?:\*(?!\*)|[·×]|\\(?:cdot|times)(?![A-Za-z]))/;
const LATEX_FUNCTION = new RegExp(`^\\s*(?:\\\\(${COMMANDS.join('|')})|(${Object.keys(FUNCTIONS).join('|')})(?!\\d))(?![A-Za-z])`);
const LATEX_POWER = new RegExp(`^\\s*(?:\\^|([${SUPERSCRIPTS}]+))`);
const LATEX_SHORT = /^\s*(?:\d|[A-Za-z])/;
/** The last argument without braces, as in \frac12 and \sqrt2: only where nobody can have meant a longer one. */
const LATEX_LAST = /^\s*(?:\d|[A-Za-z])(?=\s*(?:$|[-−+*·×/)}|]|\\(?:cdot|times|right)(?![A-Za-z])))/;
const LATEX_RADICAND = /^\s*(?:\d+(?:\.\d+)?|\\?pi|π|[A-Za-z])(?=\s*(?:$|[-−+*·×/)}|]|\\(?:cdot|times|right)(?![A-Za-z])))/;
/** Letters that are hardly a product: a function without its backslash, a differential such as dx, and words. */
const NO_PRODUCT = /pi|sin|cos|tan|cot|exp|log|abs|ln|lg|sec|csc|tg|lim|max|min|det|arg|mod|sgn|erf|arc|gcd|dim|ker|inf|sup|var|cov|cis|div|rot|d[tuxyz]$|^(?:or|om|if|and|och)$|.{4}/i;
/** The real and the imaginary part. "re" is r*e. */
const PARTS = /^(?:Re|Im)$/;

function fromLatex(source: string): string {
  // "10{,}000" is ten thousand in English texts and ten with three decimals in Swedish ones.
  if (/(?:^|\D)[1-9]\d{0,2}(?:,|\{,\})\d{3}(?!\d)/.test(source)) throw new Kept();
  const text = source
    .replace(/\\(?:left|right)(?![A-Za-z]|\s*\|)/g, '')
    .replace(/(\d)\{,\}(?=\d)/g, '$1.')
    .replace(/(\\\\)|\\[,;:! ]/g, (_, lineBreak?: string) => lineBreak ?? ' ');
  let at = 0;
  let depth = 0;
  // Inside |...|, where the next | closes.
  let bars = false;

  const next = (pattern: RegExp) => pattern.test(text.slice(at));
  const take = (pattern: RegExp) => {
    const found = pattern.exec(text.slice(at));
    if (found) at += found[0].length;
    return found;
  };
  /** Whether a factor follows without a sign for "times". */
  const followed = () => !next(LATEX_TIMES) && !next(LATEX_POWER) && !next(bars ? /^\s*(?:$|[-−+*/)}|]|\\right\s*\|)/ : /^\s*(?:$|[-−+*/)}]|\\right\s*\|)/);
  /** `unclear`: what stands here when brackets would help. */
  const stuck = (unclear: RegExp) => new Kept(next(/^\s*$/) ? 'halfTyped' : next(unclear) ? 'twoWays' : undefined);

  function within(close: RegExp, inBars = false): Written {
    if (depth >= MAX_DEPTH) throw new Kept();
    const outer = bars;
    depth += 1;
    bars = inBars;
    const inside = sum();
    if (inside.text === '' || !take(close)) throw new Kept();
    bars = outer;
    depth -= 1;
    return inside;
  }
  const braces = () => (take(/^\s*\{/) ? within(/^\s*\}/) : undefined);
  const inBrackets = ({ text: inside }: Written): Written => ({ text: `(${inside})`, level: 4 });
  const atLeast = (level: number, part: Written) => (part.level < level ? inBrackets(part) : part).text;

  function sum(): Written {
    const sign = take(/^\s*([-−+])/)?.[1];
    let left = term();
    if (sign !== undefined) left = { text: sign + left.text, level: 1 };
    for (let operator; (operator = take(/^\s*([-−+])/)?.[1]); ) left = { text: left.text + operator + term().text, level: 1 };
    return left;
  }

  function times(left: Written, last: Written, right: Written): Written {
    return { text: `${left.text}${last.unknown || right.unknown ? ' ' : '*'}${right.text}`, level: 2 };
  }
  /** `right` stands directly after `last`. */
  function beside(last: Written, right: Written) {
    // "x 2", "1 000", and 2\frac{1}{2}, which is 2.5 or 1.
    const afterNumber = /^[\d.,]+$/.test(last.text);
    if (afterNumber && /^\d+\/\d+$/.test(right.text)) throw twoWays();
    if (!last.unknown && right.level !== 2 && /^[\d.]/.test(right.text)) throw new Kept(afterNumber ? undefined : 'twoWays');
  }

  function term(): Written {
    let last = factor();
    let left = last;
    for (;;) {
      if (take(LATEX_TIMES)) {
        last = factor();
        left = { text: `${left.text}*${last.text}`, level: 2 };
      } else if (take(/^\s*\//)) {
        last = factor();
        left = { text: `${left.text}/${atLeast(3, last)}`, level: 2 };
        // "1/2x" is x/2 or 1/(2x).
        if (followed()) throw twoWays();
      } else if (followed()) {
        const right = factor(true);
        beside(last, right);
        left = times(left, last, right);
        last = right;
      } else {
        return left;
      }
    }
  }

  /** What stands after ^, or the superscript digits. */
  function exponent([, superscript]: RegExpExecArray): Written {
    if (superscript !== undefined) return { text: digitsOf(superscript), level: 4 };
    // "x^23" is x²·3 in LaTeX.
    const short = take(/^\s*(?:\d(?![\d.,])|[A-Za-z](?![A-Za-z\d]))/)?.[0].trim();
    if (short !== undefined) return { text: short, level: 4 };
    const inside = braces() ?? (take(/^\s*\(/) ? within(/^\s*\)/) : undefined);
    if (inside === undefined) throw stuck(/^\s*[\w\-−\\]/);
    return inside;
  }

  /** `implicit`: directly after another factor. */
  function factor(implicit = false): Written {
    const base = atom(implicit);
    const power = take(LATEX_POWER);
    if (!power) return base;
    const { text: raised } = exponent(power);
    if (base.level < 4 || next(LATEX_POWER)) throw twoWays();
    return { text: `${base.text}^${/^\w+$/.test(raised) ? raised : `(${raised})`}`, level: 3, ...(base.unknown && { unknown: true }) };
  }

  function atom(implicit = false): Written {
    // Half-typed: "x+" is still to go on.
    if (next(/^\s*$/)) return { text: '', level: 4 };
    const number = take(/^\s*(\d+(?:[.,]\d+)?|\.\d+)/)?.[1];
    if (number !== undefined) {
      // "1.5e-3" is 0.0015 or 1.5e - 3.
      if (next(/^[eE][-−+]?\d/)) throw twoWays();
      return { text: number, level: 4 };
    }
    if (take(/^\s*\(/)) return inBrackets(within(/^\s*\)/));
    const bar = take(/^\s*(\\left\s*)?\|/);
    if (bar) return absolute(bar[1] !== undefined, implicit);
    const inside = braces();
    if (inside !== undefined) {
      // The braces in {x+1}y are not seen.
      if (inside.level === 1) throw twoWays();
      return inside;
    }
    const called = take(LATEX_FUNCTION);
    if (called) return application(called[1] ?? called[2] ?? '');
    if (take(/^\s*(?:\\pi(?![A-Za-z])|pi(?![A-Za-z\d])|π)/)) return { text: 'pi', level: 4 };
    if (take(/^\s*\\[dt]?frac(?![A-Za-z])/)) {
      const [above, below] = [argument(LATEX_SHORT), argument(LATEX_LAST)];
      return { text: `${atLeast(2, above)}/${atLeast(3, below)}`, level: 2 };
    }
    if (next(/^\s*√/) && /(?:[⁰¹²³⁴-⁹]|\^\s*[\dA-Za-z])\s*$/.test(text.slice(0, at))) throw twoWays();
    const sign = take(/^\s*(\\sqrt(?![A-Za-z])|√)/)?.[1];
    if (sign !== undefined) return root(sign === '√' ? LATEX_RADICAND : LATEX_LAST);
    return letter() ?? unknown();
  }

  function argument(withoutBraces: RegExp): Written {
    const short = take(withoutBraces)?.[0].trim();
    if (short !== undefined) return { text: short.replace('\\', ''), level: 4 };
    const inside = braces();
    if (inside === undefined) throw stuck(/^\s*\w/);
    return inside;
  }

  /** `paired`: \left|x\right|, where it is clear which bars belong together. */
  function absolute(paired: boolean, implicit: boolean): Written {
    const { text: inside } = within(paired ? /^\s*\\right\s*\|/ : /^\s*\|/, !paired);
    // "|x|y|z|" has two readings, and "a|b|c" and "a|b|-c" are columns of a matrix too.
    if (!paired && ((followed() && (implicit || text.slice(at).includes('|'))) || (implicit && next(/^\s*[-−+]/)))) throw twoWays();
    return { text: `abs(${inside})`, level: 4 };
  }

  function root(withoutBraces: RegExp): Written {
    const index = take(/^\s*\[\s*([1-9]\d*)\s*\]/)?.[1];
    const bracket = take(/^\s*\(/) !== null;
    const inside = bracket ? within(/^\s*\)/) : argument(withoutBraces);
    // "√(x+1)^2" is (√(x+1))^2 or √((x+1)^2).
    if (bracket && next(LATEX_POWER)) throw twoWays();
    if (index === undefined) return { text: `sqrt(${inside.text})`, level: 4 };
    // The cube root of -8 is -2, but the grader's (-8)^(1/3) is a complex number. So is that of any other negative constant.
    const names: string[] = inside.text.match(/[A-Za-z]+/g) ?? [];
    const constant = names.every((name) => name.length > 1 || name === 'e');
    const positive = !/[-−]/.test(inside.text) && names.every((name) => ['pi', 'e', 'sqrt'].includes(name));
    if (constant ? !positive : /^\(*[-−]/.test(inside.text)) throw new Kept();
    return { text: `${atLeast(4, inside)}^(1/${index})`, level: 3 };
  }

  /** `nested`: inside another function without brackets, as in \ln \sin x. */
  function application(name: string, nested = false): Written {
    if (depth >= MAX_DEPTH) throw new Kept();
    depth += 1;
    const power = take(LATEX_POWER);
    const raised = power ? exponent(power).text : undefined;
    // \sin^{-1} is arcsin or 1/sin.
    if (raised !== undefined && !(SQUARED.includes(name) && /^[1-9]\d*$/.test(raised))) throw twoWays();
    const inside = take(/^\s*\(/) ? within(/^\s*\)/) : bareArgument(name, nested);
    depth -= 1;
    const written = `${name}(${inside.text})`;
    return raised === undefined ? { text: written, level: 4 } : { text: `${written}^${raised}`, level: 3 };
  }

  function bareArgument(name: string, nested: boolean): Written {
    let inside = braces();
    if (inside === undefined) {
      const called = take(LATEX_FUNCTION);
      inside = called ? application(called[1] ?? called[2] ?? '', true) : simpleArgument(name);
      nested ||= called !== null;
    }
    if (inside.level === 1 || inside.text === '') throw twoWays();
    const from = at;
    const goesOn = take(LATEX_TIMES) !== null || followed();
    // \sin x \cos x is a product, but \sin x e^x, \sin x/2, \sin x^2 and \sin 2\cos x have two readings.
    if (next(/^\s*\//) || next(LATEX_POWER) || (goesOn && (nested || /^[\d.,]+$/.test(inside.text) || !next(LATEX_FUNCTION)))) throw twoWays();
    at = from;
    return /^\(/.test(inside.text) && inside.level === 4 ? { text: inside.text.slice(1, -1), level: 1 } : inside;
  }

  /** The 2\pi x of \sin 2\pi x: a number, π and letters without a space, or one other part. \ln 2 x, \ln\pi x and \ln 2\sqrt{x} have two readings. */
  function simpleArgument(name: string): Written {
    const parts: Written[] = [];
    if (next(/^\s*[\d.]/)) parts.push(atom());
    if (next(parts.length === 0 ? /^\s*(?:\\pi(?![A-Za-z])|π)/ : /^(?:\\pi(?![A-Za-z])|π)/)) parts.push(atom());
    const spaced = parts.length === 0 || (parts.at(-1)?.text === 'pi' && !['ln', 'log', 'lg'].includes(name));
    if (next(spaced ? /^\s*[A-Za-z]/ : /^[A-Za-z]/)) do parts.push(atom()); while (next(/^[A-Za-z]/));
    else if (parts.length === 0 && next(/^\s*[\\|√]/) && followed()) parts.push(atom());
    const [first, ...others] = parts;
    if (first === undefined) throw stuck(/^\s*[-−\\]/);
    return others.reduce((left, right, i) => times(left, parts[i] ?? left, right), first);
  }

  function letter(): Written | undefined {
    const run = /^\s*([A-Za-z]+)(\d*)/.exec(text.slice(at));
    if (!run) return undefined;
    const [all, letters = '', digits = ''] = run;
    if (digits !== '' || (letters.length > 1 && (NO_PRODUCT.test(letters) || PARTS.test(letters) || UNITS.includes(letters)))) {
      at += all.length;
      return { text: letters + digits, level: 4, unknown: true };
    }
    at += all.length - letters.length + 1;
    return { text: letters.charAt(0), level: 4 };
  }

  function unknown(): Written {
    const part = take(/^\s*(\\(?:[A-Za-z]+|[^])|[^])/u)?.[1] ?? '';
    // The grader reads these somewhere: only a part that it refuses everywhere may stay in the result.
    if (/^[-−+*·×/^(){}.,;|]$/.test(part) || part.trim() === '') throw new Kept();
    return { text: part, level: 4, unknown: true };
  }

  const { text: result } = sum();
  if (result === '' || !next(/^\s*$/)) throw new Kept();
  return result;
}
