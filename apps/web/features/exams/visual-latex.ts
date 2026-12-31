import { EMPTY_PLACE, readingOf } from './answers';
import { toGraderText } from './typed-maths';

/** Stands for the digits that "2." waits for while `toGraderText` reads the formula. Nobody types 30 zeros. */
const WAITS = `.${'0'.repeat(30)}`;

/**
 * Directly inside log and ln a comma separates the base (`hasUnclearComma` in answers.ts), so there it stays a comma, and log(8,2) is as
 * unclear as in the text field. Elsewhere {,} is the comma of a decimal number, so that 1,125 is not taken for the thousands of an English text.
 */
function commas(latex: string): string {
  const inLog = [false];
  return latex.replace(/(?:\\(?:log|ln)(?:\^(?:\d|\{\d+\}))?\s*)?(?:\\left\s*)?\(|(?:\\right\s*)?\)|\{,\}|\.(?!\d)|[{}]/g, (token, at: number) => {
    // "2," and "2." wait for their digits.
    if (token === '.') return WAITS;
    if (token === '{,}') return inLog.at(-1) ? ',' : /^\d/.test(latex.slice(at + 3)) ? '.' : WAITS;
    if (/[({]$/.test(token)) inLog.push(/^\\l[on]/.test(token));
    else inLog.pop();
    return token;
  });
}

/** The draft for the LaTeX of the visual editor. LaTeX that `toGraderText` cannot read stays between `$` signs, which the grader refuses. */
export function textOf(latex: string): string {
  const tidy = commas(latex)
    .replace(/\\placeholder(?:\[[^\]]*\])?\{[^{}]*\}/g, EMPTY_PLACE)
    .replace(/\\exponentialE(?![A-Za-z])|\\mathrm\{e\}/g, 'e')
    // MathLive leaves the braces around one digit out: \frac12x and x^23 are ½x and x²3.
    .replace(/\\frac(\d)(\d)/g, '\\frac{$1}{$2}')
    .replace(/(\\sqrt|\^)(\d)/g, '$1{$2}');
  return tidy.trim() === '' ? '' : toGraderText(`$${tidy}$`).replaceAll(WAITS, `.${EMPTY_PLACE}`);
}

/** The LaTeX that shows a draft in the editor. Undefined for a text that is half-typed or cannot be read. */
export function latexOf(text: string): string | undefined {
  if (text.trim() === '') return '';
  const reading = readingOf(text);
  return reading && 'latex' in reading ? reading.latex : undefined;
}

/** Whether what the editor made of a draft is still the same formula. log(8, 2) is not: the editor's own LaTeX for it cannot be read back. */
export const shows = (latex: string, text: string) => {
  const again = textOf(latex);
  return again === text || (latexOf(text) !== undefined && latexOf(again) === latexOf(text));
};
