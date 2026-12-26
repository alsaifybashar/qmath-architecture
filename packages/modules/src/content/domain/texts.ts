import type { Locale } from './catalog.js';

/** One `{{expression}}` of a text, with what stands around it. */
export interface Placeholder {
  source: string;
  start: number;
  end: number;
  inMaths: boolean;
  /** A negative number needs brackets here: `x + (-3)`, `(-3)^2`. */
  brackets: boolean;
  /** Why its number could be misread here. */
  problem?: string;
}

const PLACEHOLDER = /\{\{([^{}]+)\}\}/g;
/** What @qmath/render reads first at each point: an escape, `$$...$$` or `$...$` (packages/render/src/markdown.ts). */
const MARKUP = /\\[\s\S]|(\$\$)(?!\$\$)([\s\S]+?)(?<!\\)\$\$|(\$)(?![\s$])([\s\S]*?[^\s\\])\$(?!\d)/g;

const USE_MATHS = 'write maths between dollar signs, such as $2 \\cdot 3$';
/**
 * What ordinary text, outside maths, never holds: Markdown can hide it, and with it a number or a sign. Refused also where it
 * happens to be harmless, so that the rule is one an author can remember. A price is written `\$5`.
 */
const NOT_IN_TEXT: readonly [pattern: RegExp, reason: string][] = [
  [/\*/, `Text outside maths cannot hold *; ${USE_MATHS}, and leave out bold and italics`],
  [/_/, `Text outside maths cannot hold _; ${USE_MATHS}, and leave out bold and italics`],
  [/`/, 'Text cannot hold the code sign `; leave it out'],
  [/~~/, 'Text cannot hold ~~; leave it out'],
  [/\\/, `Text outside maths cannot hold \\, except in \\$ for a dollar sign; ${USE_MATHS}`],
  [/\[/, `Text outside maths cannot hold [, which starts a link or picture; ${USE_MATHS}`],
  [/&(?:#|[a-z])/i, 'Text cannot hold a code such as &ast; or &#42;; write the sign itself, or a space after &'],
  [/<[^\s<>]+>/, 'Text cannot hold an address in <...>; leave out < and >'],
];
/** What no line starts with, also within maths, where it ends the maths. The number of a list is counted, not copied. */
const NOT_AT_LINE_START = /^[ \t]*(?:>|:::|(?:[-+*]|\d+[.)]|#{1,6})(?:[ \t]|$))/m;
/** A line of only these is a rule, a heading or a table. */
const NOT_A_LINE = /^[ \t]*[-=:|*_][-=:|*_ \t]*$/m;
const CODE_BLOCK = /(?:^|(?:^|\n)[ \t]*\n)(?: {4}| {0,3}\t)/;
const INVISIBLE = /(?![\n\t])[\p{Cc}\p{Cf}]/u;
/** LaTeX that does not show what is written: a comment, invisible maths, and a command given another meaning. */
const HIDDEN_IN_MATHS = /(?<!\\)(?:\\\\)*%|\\(?:[hv]?phantom|[egx]?def|(?:re)?newcommand|providecommand|(?:future)?let|global|long)(?![A-Za-z])/;

/** How far to look for the neighbours of a number in maths: the patterns below are slow on long texts. */
const NEAR = 200;
const DIGIT_BEFORE = /\d\.?$/;
const DIGIT_AFTER = /^\.?\d/;
const COMMA_BEFORE = /\d(?:,|\{,\})$/;
const COMMA_AFTER = /^(?:,|\{,\})\d/;
const NUMBER_GROUP = String.raw`\{[\s\d.,{}]*\}`;
/** A braced number reads on into the next one, `{2}{{a}}`, unless it is an argument, power or index: `\frac{1}{{a}}`. */
const GROUP_BEFORE = new RegExp(`${NUMBER_GROUP}$`);
const ARGUMENT_BEFORE = new RegExp(String.raw`(?:\\[dt]?(?:frac|binom)|\\sqrt|[\^_}\]])\s*${NUMBER_GROUP}$`);
const GROUP_AFTER = new RegExp(`^${NUMBER_GROUP}`);
/** Invisible or nearly so between two digits. */
const SPACING = String.raw`\s|~|\\[,;:! ]`;
const OPEN_END = new RegExp(`(?:${SPACING}|\\{)+$`);
const CLOSE_START = new RegExp(`^(?:${SPACING}|\\})+`);
/** Where a number stands alone although something comes before it: `x^{{a}}`, `\frac{{{a}}}{2}`. */
const OWN_PLACE = /(?:\\[dt]?frac|\\sqrt|(?<!\\)[\^_])\s*$/;
const OWN_GROUP = /(?:\\[dt]?frac|\\sqrt|(?<!\\)[\^_])\s*\{\s*$/;
/**
 * The only neighbours between which a negative number keeps its meaning without brackets. Everything else gets them: a
 * power has too many notations to list (`^2`, `⁴`, `&sup2;`, `\hspace{1pt}^2`, "squared"), and `x² -3` reads as a subtraction.
 */
const SAFE_BEFORE = /(?:^|[=([,;:])\s*$/;
const SAFE_AFTER = /^(?:[A-Za-z]|\s*(?:$|[-+−·×÷=)\]]|[.,;:?]+(?:\s|$)))/;
const SAFE_BEFORE_MATHS = /(?:[=([,;<>]|\\(?:leq?|geq?|neq?|lt|gt|approx|in|to))$/;
const SAFE_AFTER_MATHS = /^(?:[A-Za-z\-+=<>/),;:\]]|\.\s*$|\\(?:cdot|times|leq?|geq?|neq?|lt|gt|approx)(?![A-Za-z]))/;

/** The maths of a text, and the rest with a 0 for each character of maths and each `\$`. */
function mathsOf(masked: string): { ranges: [from: number, to: number][]; plain: string } {
  const ranges: [number, number][] = [];
  const plain = masked.replace(MARKUP, (match, display: string | undefined, inDisplay: string, inline: string | undefined, inInline: string, at: number) => {
    const delimiter = display ?? inline;
    if (!delimiter && match !== '\\$') return match;
    if (delimiter) ranges.push([at + delimiter.length, at + delimiter.length + (display ? inDisplay : inInline).length]);
    return '0'.repeat(match.length);
  });
  return { ranges, plain };
}

/** Why Markdown may not show all of a text that is drawn with numbers in it. Placeholders are masked by digits. */
export function textProblems(masked: string): string[] {
  const text = masked.replace(/\r\n?/g, '\n');
  const { ranges, plain } = mathsOf(text);
  const maths = ranges.map(([from, to]) => text.slice(from, to));
  return [
    ...NOT_IN_TEXT.flatMap(([pattern, reason]) => (pattern.test(plain) ? [reason] : [])),
    ...(NOT_AT_LINE_START.test(text) ? ['A line cannot start with -, +, *, #, >, ::: or the number of a list, such as 1.; write a word before it'] : []),
    ...(NOT_A_LINE.test(text) ? ['A line cannot hold only signs such as --- or ==='] : []),
    ...(CODE_BLOCK.test(text) ? ['A paragraph cannot start with a tab or four spaces'] : []),
    ...(INVISIBLE.test(text) ? ['Has an invisible character; write the text again instead of pasting it'] : []),
    // The renderer ends a paragraph, and so its maths, at an empty line.
    ...(plain.includes('$') || maths.some((m) => /\n[ \t]*\n|(?<!\\)\$/.test(m)) ? ['Has a $ that is not maths, which is written \\$'] : []),
    ...(maths.some((m) => HIDDEN_IN_MATHS.test(m)) ? ['Maths cannot hold % (write \\%), \\phantom or a command that gives another one a new meaning'] : []),
  ];
}

/** The placeholders of a text, and what makes the text itself unusable. */
export function readText(text: string, locale: Locale): { placeholders: Placeholder[]; problems: string[] } {
  const masked = text.replace(PLACEHOLDER, (match) => '0'.repeat(match.length));
  const left = text.replace(PLACEHOLDER, ' ').replace(/\\[\s\S]/g, ' ');
  let depth = 0;
  const unbalanced = [...left].some((c) => (depth += c === '{' ? 1 : c === '}' ? -1 : 0) < 0) || depth !== 0;
  const problems = [...(left.includes('{{') || unbalanced ? ['Has a { or } without its pair, or a {{...}} that is not an expression'] : []), ...textProblems(masked)];
  const { ranges } = mathsOf(masked);

  const placeholders = [...text.matchAll(PLACEHOLDER)].map((match): Placeholder => {
    const start = match.index;
    const end = start + match[0].length;
    const range = ranges.find(([from, to]) => from <= start && end <= to);
    const place = { source: match[1] as string, start, end, inMaths: range !== undefined };
    const sv = locale === 'sv';
    const touches = (before: string, after: string) =>
      DIGIT_BEFORE.test(before) || DIGIT_AFTER.test(after) || (sv && (COMMA_BEFORE.test(before) || COMMA_AFTER.test(after)));
    let slashes = 0;
    while (masked[start - slashes - 1] === '\\') slashes += 1;
    const escaped = slashes % 2 === 1 ? 'Stands right after a backslash' : undefined;
    const joined = 'Stands next to another number, so the two read as one; write a sign between them';

    if (range === undefined) {
      const before = masked.slice(0, start);
      const after = masked.slice(end);
      const problem = escaped ?? (touches(before, after) ? joined : undefined);
      return { ...place, brackets: !SAFE_BEFORE.test(before) || !SAFE_AFTER.test(after), ...(problem ? { problem } : {}) };
    }

    const [from, to] = range;
    const rawBefore = masked.slice(Math.max(from, start - NEAR), start);
    const rawAfter = masked.slice(end, Math.min(to, end + NEAR));
    const inner = rawBefore.replace(OPEN_END, '');
    // Maths that begins here continues the text right before its dollar sign, and the same at its end.
    const before = inner === '' ? masked.slice(0, from).replace(/\$+$/, '') : inner;
    const rest = rawAfter.replace(CLOSE_START, '');
    const after = rest === '' ? masked.slice(to).replace(/^\$+/, '') : rest;
    const opensGroup = /^\s*\{/.test(rawAfter) || /\{\s*$/.test(rawBefore);
    const grouped = (GROUP_BEFORE.test(rawBefore.trimEnd()) && !ARGUMENT_BEFORE.test(rawBefore.trimEnd()))
      || (opensGroup && GROUP_AFTER.test(rest) && !/(?:\\[dt]?(?:frac|binom)|[}\]])$/.test(inner));
    const lost = (inner === '' && start - from > NEAR) || (rest === '' && to - end > NEAR) ? 'Stands next to a long empty part' : undefined;
    const problem = escaped ?? lost ?? (touches(before, after) || grouped ? joined : undefined);
    const alone = OWN_PLACE.test(rawBefore) || (OWN_GROUP.test(rawBefore) && /^\s*\}/.test(rawAfter));
    const safe = (inner === '' ? SAFE_BEFORE : SAFE_BEFORE_MATHS).test(before) && (rest === '' ? SAFE_AFTER : SAFE_AFTER_MATHS).test(after);
    return { ...place, brackets: !alone && !safe, ...(problem ? { problem } : {}) };
  });
  return { placeholders, problems };
}

/** The text with a number in each placeholder. In maths it is one group, so `x^{{a}}` and `\frac{{a}}{2}` hold all of it. */
export function writeText(text: string, locale: Locale, numbers: (source: string) => string): string {
  let out = '';
  let from = 0;
  for (const p of readText(text, locale).placeholders) {
    const value = locale === 'sv' ? numbers(p.source).replace('.', p.inMaths ? '{,}' : ',') : numbers(p.source);
    const shown = p.brackets && value.startsWith('-') ? `(${value})` : value;
    out += text.slice(from, p.start) + (p.inMaths ? `{${shown}}` : shown);
    from = p.end;
  }
  return out + text.slice(from);
}
