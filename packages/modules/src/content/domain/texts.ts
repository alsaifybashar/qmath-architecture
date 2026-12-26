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
/** What @qmath/render reads first at each point: an escape, a code span, `$$...$$` or `$...$` (packages/render/src/markdown.ts). */
const MARKUP = /\\[\s\S]|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|(\$\$)([\s\S]+?)(?<!\\)\$\$|(\$)(?![\s$])([\s\S]*?[^\s\\])\$(?!\d)/g;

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

/** The maths of a text, and a `$` that opens none. Placeholders are masked by digits, which is what students get there. */
function mathsOf(masked: string): { ranges: [from: number, to: number][]; stray: boolean } {
  const ranges: [number, number][] = [];
  let blank = false;
  const rest = masked.replace(MARKUP, (match, _ticks, display: string | undefined, inDisplay: string, inline: string | undefined, inInline: string, at: number) => {
    const delimiter = display ?? inline;
    if (delimiter) {
      const content = display ? inDisplay : inInline;
      ranges.push([at + delimiter.length, at + delimiter.length + content.length]);
      // The renderer ends a paragraph, and so its maths, at an empty line.
      blank ||= /\n\s*\n/.test(content);
    }
    return ' '.repeat(match.length);
  });
  return { ranges, stray: blank || rest.includes('$') };
}

/** The placeholders of a text, and what makes the text itself unusable. */
export function readText(text: string, locale: Locale): { placeholders: Placeholder[]; problems: string[] } {
  const masked = text.replace(PLACEHOLDER, (match) => '0'.repeat(match.length));
  const problems: string[] = [];
  const left = text.replace(PLACEHOLDER, ' ').replace(/\\[\s\S]/g, ' ');
  let depth = 0;
  const unbalanced = [...left].some((c) => (depth += c === '{' ? 1 : c === '}' ? -1 : 0) < 0) || depth !== 0;
  if (left.includes('{{') || unbalanced) problems.push('Has a { or } without its pair, or a {{...}} that is not an expression');
  const { ranges, stray } = mathsOf(masked);
  if (stray) problems.push('Has a $ that is not maths, which is written \\$');

  const placeholders = [...text.matchAll(PLACEHOLDER)].map((match): Placeholder => {
    const start = match.index;
    const end = start + match[0].length;
    const range = ranges.find(([from, to]) => from <= start && end <= to);
    const place = { source: match[1] as string, start, end, inMaths: range !== undefined };
    const sv = locale === 'sv';
    const touches = (before: string, after: string) =>
      DIGIT_BEFORE.test(before) || DIGIT_AFTER.test(after) || (sv && (COMMA_BEFORE.test(before) || COMMA_AFTER.test(after)));
    const slashes = /\\*$/.exec(masked.slice(0, start))?.[0].length ?? 0;
    const escaped = slashes % 2 === 1 ? 'Stands right after a backslash' : undefined;
    const joined = 'Stands next to another number, so the two read as one; write a sign between them';

    if (range === undefined) {
      const before = masked.slice(0, start).replace(/[*_`~]+$/, '');
      const after = masked.slice(end).replace(/^[*_`~]+/, '');
      const emphasis = /[\p{L}\d)]\*$/u.test(masked.slice(0, start)) || /^\*[\p{L}\d(\\]/u.test(masked.slice(end));
      const problem = escaped ?? (touches(before, after) ? joined : emphasis ? 'Stands next to a *, which Markdown hides; use maths' : undefined);
      const brackets = !SAFE_BEFORE.test(before) || !SAFE_AFTER.test(after);
      return { ...place, brackets, ...(problem ? { problem } : {}) };
    }

    const [from, to] = range;
    const rawBefore = masked.slice(from, start);
    const rawAfter = masked.slice(end, to);
    const inner = rawBefore.replace(OPEN_END, '');
    // Maths that begins here continues the text right before its dollar sign, and the same at its end.
    const before = inner === '' ? masked.slice(0, from).replace(/\$+$/, '').replace(/[*_`~]+$/, '') : inner;
    const rest = rawAfter.replace(CLOSE_START, '');
    const after = rest === '' ? masked.slice(to).replace(/^\$+/, '').replace(/^[*_`~]+/, '') : rest;
    const opensGroup = /^\s*\{/.test(rawAfter) || /\{\s*$/.test(rawBefore);
    const grouped = (GROUP_BEFORE.test(rawBefore.trimEnd()) && !ARGUMENT_BEFORE.test(rawBefore.trimEnd()))
      || (opensGroup && GROUP_AFTER.test(rest) && !/(?:\\[dt]?(?:frac|binom)|[}\]])$/.test(inner));
    const problem = escaped ?? (touches(before, after) || grouped ? joined : undefined);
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
