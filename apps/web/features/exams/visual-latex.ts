import { EMPTY_PLACE, readingOf } from './answers';
import { toGraderText } from './typed-maths';

/** The draft for the LaTeX of the visual editor. LaTeX that `toGraderText` cannot read stays between `$` signs, which the grader refuses. */
export function textOf(latex: string): string {
  const tidy = latex
    .replace(/\\placeholder(?:\[[^\]]*\])?\{[^{}]*\}/g, EMPTY_PLACE)
    .replace(/\\exponentialE(?![A-Za-z])|\\mathrm\{e\}/g, 'e')
    // The comma of a decimal number, so that 1,125 is not taken for the thousands of an English text.
    .replace(/(\d)\{,\}(?=\d)/g, '$1.')
    // MathLive leaves the braces around one digit out: \frac12x and x^23 are ½x and x²3.
    .replace(/\\frac(\d)(\d)/g, '\\frac{$1}{$2}')
    .replace(/(\\sqrt|\^)(\d)/g, '$1{$2}');
  return tidy.trim() === '' ? '' : toGraderText(`$${tidy}$`);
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
