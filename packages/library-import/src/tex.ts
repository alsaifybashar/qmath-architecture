import katex from 'katex';

/** The macro block of a page as KaTeX macros. `ours` replace the author's where KaTeX cannot say what he says. */
export function macrosOf(block: string, ours: Record<string, string> = {}): Record<string, string> {
  const macros: Record<string, string> = {};
  let rest = block.trim();
  while (rest !== '') {
    // MathJax loads it; KaTeX has `\cancel` built in.
    const required = /^\\require\{cancel\}\s*/.exec(rest);
    if (required) {
      rest = rest.slice(required[0].length);
      continue;
    }
    // KaTeX has no `\DeclareMathOperator`; `\operatorname` is what it stands for.
    const operator = /^\\DeclareMathOperator\{(\\[A-Za-z]+)\}\{([A-Za-z]+)\}\s*/.exec(rest);
    if (operator) {
      const [all, name = '', word = ''] = operator;
      macros[name] = `\\operatorname{${word}}`;
      rest = rest.slice(all.length);
      continue;
    }
    // A colour for blanks to fill in, used only by \fillinmath: without it a formula with a blank fails to render.
    const skipped = /^\\definecolor\{fillinmathshade\}\{gray\}\{0\.9\}\s*|^\\newcommand\{\\fillinmath\}\[1\](?=\{)/.exec(rest);
    const start = skipped ? null : /^\\(?:re)?newcommand\{(\\[A-Za-z]+)\}(?:\[(\d)\](?:\[([^\]{}]*)\])?)?(?=\{)/.exec(rest);
    if (!skipped && !start) throw new Error(`Unknown macro definition: ${rest.slice(0, 80)}`);
    rest = rest.slice((skipped ?? start)?.[0].length);
    if (skipped && !rest.startsWith('{')) continue;
    const end = closing(rest);
    let body = rest.slice(1, end);
    rest = rest.slice(end + 1).trimStart();
    if (!start) continue;
    const [, name = '', declared = '0', byDefault] = start;
    // KaTeX macros have no argument that may be left out, so it always has its default here. `withDefaults` names them.
    if (byDefault !== undefined) body = body.replaceAll(/#(\d)/g, (_, n: string) => (n === '1' ? byDefault : `#${Number(n) - 1}`));
    const count = Number(declared) - (byDefault === undefined ? 0 : 1);
    if (ours[name] !== undefined) continue;
    const used = Math.max(0, ...[...body.matchAll(/#(\d)/g)].map((m) => Number(m[1])));
    // KaTeX reads the number of arguments from the body.
    if (used !== count) throw new Error(`${name} takes ${count} arguments and uses ${used}`);
    // The \color of the author's page (MathJax) colours its second argument; that of KaTeX everything behind it.
    macros[name] = body.replaceAll(/\\color(?=\{\w+\}\{)/g, '\\textcolor').replaceAll(/\s+/g, ' ');
  }
  return { ...macros, ...ours };
}

/** Macros whose first argument may be left out. A formula that gives it cannot be shown. */
export const withDefaults = (block: string): string[] => [...block.matchAll(/newcommand\{\\([A-Za-z]+)\}\[\d\]\[/g)].map((m) => m[1] ?? '');

function closing(tex: string): number {
  let depth = 0;
  for (let i = 0; i < tex.length; i += 1) {
    if (tex[i] === '\\') i += 1;
    else if (tex[i] === '{') depth += 1;
    else if (tex[i] === '}' && (depth -= 1) === 0) return i;
  }
  throw new Error(`No closing brace: ${tex.slice(0, 80)}`);
}

/** Throws when the reader could not show the formula. The options are those of the reader (format.md), but the reader does not throw; the limits are those of the lessons. */
export function checkTex(tex: string, display: boolean, macros: Record<string, string>): void {
  const html = katex.renderToString(tex, {
    displayMode: display,
    macros: { ...macros },
    maxExpand: 500,
    maxSize: 20,
    strict: 'ignore',
    throwOnError: true,
    trust: false,
  });
  // With `trust: false` a command that links or loads is drawn as an error and does not throw.
  if (html.includes('#cc0000')) throw new Error('KaTeX refuses a command');
}

/** Commands without arguments. A space around a sign is one space, however the author wrote it. */
const SIGNS: Record<string, string> = {
  lambda: 'λ',
  theta: 'θ',
  real: 'ℝ',
  bcal: 'B',
  scal: 'S',
  times: '×',
  cdot: '·',
  perp: '⊥',
  circ: '°',
  det: 'det',
  cos: 'cos',
  sin: 'sin',
  pm: ' ± ',
  lt: ' < ',
  gt: ' > ',
  approx: '≈',
  arcsin: 'arcsin',
  cdots: '⋯',
  ldots: '…',
  Delta: 'Δ',
  infty: '∞',
  int: '∫',
  ln: 'ln',
  pi: 'π',
  rho: 'ρ',
  sqrt: '√',
  to: '→',
};
/** The letters with a name of three signs, such as \xvec and \xhat, and the sign over them. */
const ACCENTS: Record<string, string> = { hat: '\u0302', til: '\u0303' };
const RAISED: Record<string, string> = { 2: '²', 3: '³', 4: '⁴', T: 'ᵀ', '⊥': '⊥', '°': '°' };

/** A formula of a title, a caption or an index term as text. Only what is known: a new command needs a line here. */
export function readable(tex: string): string {
  const text = tex
    .replaceAll(/\\text\{([.,;:]+)\}/g, '$1')
    // Room between signs, and brackets that only grow.
    .replaceAll(/\\[,; !]|\\(?:left|right)(?![A-Za-z])/g, ' ')
    .replaceAll(/\\twovec(\d)(\d)/g, '($1, $2)')
    .replaceAll(/\\([A-Za-z]+)/g, (command, name: string) => SIGNS[name] ?? (/^[a-z](?:vec|hat|til)$/.test(name) ? `${name[0]}${ACCENTS[name.slice(1)] ?? ''}` : command))
    // "1/3 x" could be read as 1 over 3x.
    .replaceAll(/\\frac(\d)(\d) ?(?=[\p{L}(])/gu, '($1/$2)')
    .replaceAll(/\\frac(\d)(\d)/g, '$1/$2')
    // A derivative. Other fractions could be read wrongly on one line.
    .replaceAll(/\\frac\{(d\w)\}\{(d\w)\}/g, '$1/$2')
    // A power of more than one sign is put in brackets, so that it cannot be read wrongly; the same for the fractions below.
    .replaceAll(/\^\{([^{}234T⊥°]|[^{}]{2,})\}/g, '^($1)')
    .replaceAll(/_\{(\d+)\}/g, (_, digits: string) => [...digits].map((d) => String.fromCodePoint(0x2080 + Number(d))).join(''))
    .replaceAll(/_\{([\dA-Za-z]*[A-Za-z][\dA-Za-z]*)\}/g, '$1')
    .replaceAll(/√\{(\w)\}/g, '√$1')
    .replaceAll(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, over: string, under: string) => [over, under].map((part) => (/^[\p{L}\d]$|^\d+$/u.test(part) ? part : `(${part})`)).join('/'))
    .replaceAll(/\\coords\{([^{}]+)\}\{([^{}]+)\}/g, '⦃$1⦄_$2')
    .replaceAll(/\\laspan\{([^{}]+)\}/g, 'Span⦃$1⦄')
    .replaceAll(/\\len\{([^{}]+)\}/g, '|$1|')
    .replaceAll('-', '−')
    .replaceAll(/\^\{?([234T⊥°])\}?/g, (_, sign: string) => RAISED[sign] ?? sign)
    .replaceAll(/_(\d)/g, (_, digit: string) => String.fromCodePoint(0x2080 + Number(digit)))
    .replaceAll(/_([A-Za-zθ])/g, '$1')
    .replaceAll(/\s+/g, ' ')
    .trim();
  // A bare `^` is left only before one sign or a bracket.
  if (/[\\{}_]/.test(text)) throw new Error(`No readable text for the formula ${tex}`);
  // The braces of a set, which are shown, unlike those of TeX.
  return text.replaceAll('⦃', '{').replaceAll('⦄', '}');
}
