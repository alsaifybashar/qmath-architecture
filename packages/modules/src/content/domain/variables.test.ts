import { describe, expect, it } from 'vitest';
import { missingForPublish, type QuestionPackRow } from './question.js';
import { drawValues, fillQuestion, variableErrors, type VariableQuestion } from './variables.js';

const both = (text: string) => ({ en: text, sv: text });
const question = (over: Partial<VariableQuestion> = {}): VariableQuestion => ({
  type: 'numeric', stem: both('Compute ${{a}} \\cdot {{b}}$.'), answer_key: 'a*b', symbolic_form: null,
  solution: both('${{a}} \\cdot {{b}} = {{a*b}}$'), tolerance: null, ...over,
});
const a = { name: 'a', min: 2, max: 9, step: 1 };
const b = { name: 'b', min: 0.1, max: 0.5, step: 0.1 };
const paths = (variables: unknown, q = question()) => variableErrors(variables, q).map((e) => e.path);

describe('variableErrors', () => {
  it('accepts a numeric and a symbolic question', () => {
    expect(variableErrors([a, b], question())).toEqual([]);
    const symbolic = question({ type: 'symbolic', stem: both('Differentiate $x^{{{a}}}$.'), answer_key: 'a*x^(a-1)', solution: both('${{a}}x^{{{a-1}}}$') });
    expect(variableErrors([a], symbolic)).toEqual([]);
  });

  it.each([
    ['no list', {}, 'variables'],
    ['an empty list', [], 'variables'],
    ['a value that is no object', [null], 'variables.0'],
    ['an unknown field', [{ ...a, formula: '1' }], 'variables.0'],
    ['a function name', [{ ...a, name: 'sin' }], 'variables.0.name'],
    ['a constant name', [{ ...a, name: 'e' }], 'variables.0.name'],
    ['a name with a digit', [{ ...a, name: 'a1' }], 'variables.0.name'],
    ['a repeated name', [a, a], 'variables.1.name'],
    ['a missing bound', [{ name: 'a', min: 1, step: 1 }], 'variables.0'],
    ['more than 6 decimals', [{ ...a, step: 0.0000001 }], 'variables.0'],
    ['a step of 0', [{ ...a, step: 0 }], 'variables.0'],
    ['max below min', [{ ...a, max: 1 }], 'variables.0'],
    ['too many values', [{ ...a, max: 1_000_000 }], 'variables.0'],
    ['too many combinations', [{ ...a, max: 200 }, { ...b, max: 100 }], 'variables'],
    ['an exclusion that is no list', [{ ...a, exclude: 3 }], 'variables.0.exclude'],
    ['only excluded values', [{ ...a, max: 3, exclude: [2, 3] }], 'variables.0.exclude'],
  ])('refuses a definition with %s', (_name, variables, path) => {
    expect(paths(variables)).toEqual([path]);
  });

  it('refuses a key that is undefined for one drawn value, and accepts it once that value is excluded', () => {
    const q = question({ stem: both('{{a}}'), answer_key: '12/a', solution: both('Divide.'), tolerance: '0.01' });
    const range = { name: 'a', min: -2, max: 2, step: 1 };
    expect(variableErrors([range], q)).toEqual([{ path: 'answerKey', message: 'Undefined for a = 0' }]);
    expect(variableErrors([{ ...range, exclude: [0] }], q)).toEqual([]);
    // 0.1 + 0.2 is not exactly 0.3 in binary, but the drawn value is.
    const decimals = { name: 'a', min: 0.1, max: 0.5, step: 0.1 };
    const third = { ...q, answer_key: '1/(a - 0.3)' };
    expect(variableErrors([decimals], third)).toEqual([{ path: 'answerKey', message: 'Undefined for a = 0.3' }]);
    expect(variableErrors([{ ...decimals, exclude: [0.3] }], third)).toEqual([]);
  });

  it('names the combination that breaks a key of two variables', () => {
    const q = question({ answer_key: '1/(a - c)', stem: both('{{a}} {{c}}'), solution: null, tolerance: '0.01' });
    expect(variableErrors([{ ...a, max: 3 }, { name: 'c', min: 3, max: 4, step: 1 }], q)).toEqual([{ path: 'answerKey', message: 'Undefined for a = 3, c = 3' }]);
  });

  it.each([['x/a'], ['ln(a*x^2)'], ['sqrt(a - 1 - x^2)*x']])('refuses the symbolic key %s, undefined for every x when a is 0', (answer_key) => {
    const q = question({ type: 'symbolic', stem: both('{{a}}'), answer_key, solution: null });
    expect(variableErrors([{ name: 'a', min: 0, max: 12, step: 12 }], q)).toEqual([{ path: 'answerKey', message: 'Undefined for a = 0' }]);
    expect(variableErrors([{ name: 'a', min: 0, max: 12, step: 12, exclude: [0] }], q)).toEqual([]);
  });

  it('checks the symbolic form as well as the key', () => {
    const q = question({ type: 'symbolic', stem: both('{{a}}'), answer_key: 'a*x', symbolic_form: 'x/(a-2)', solution: null });
    expect(paths([a], q)).toEqual(['symbolicForm']);
  });

  it('refuses a text part that is undefined or too small to show for some value', () => {
    const q = (solution: string) => question({ stem: both('{{a}}'), answer_key: 'a', solution: { en: solution, sv: 'OK' } });
    const zero = { ...a, min: 0 };
    expect(variableErrors([zero], q('{{1/a}}'))).toEqual([{ path: 'solution.en', message: 'Undefined for a = 0' }]);
    expect(paths([a], q('{{a/10^9}}'))).toEqual(['solution.en']);
  });

  it('needs a tolerance when an answer cannot be typed exactly', () => {
    const q = question({ stem: both('{{a}}'), answer_key: '1/a', solution: null });
    expect(variableErrors([a], q)).toEqual([{ path: 'answerKey', message: 'Needs a tolerance: the answer has more than 6 decimals for a = 3' }]);
    expect(variableErrors([a], { ...q, tolerance: '0.01' })).toEqual([]);
    expect(paths([{ ...a, min: 3 }], { ...q, answer_key: '1000000/a' })).toEqual(['answerKey']);
  });

  it('refuses unknown names, a number the stem does not show, and other question types', () => {
    expect(paths([a], question({ stem: both('{{a}}'), answer_key: 'a*x', solution: null }))).toEqual(['answerKey']);
    expect(paths([a], question({ stem: both('{{a}} {{c}}'), answer_key: 'a', solution: null }))).toEqual(['stem.en', 'stem.sv']);
    expect(paths([a], question({ stem: { en: '{{a}}', sv: 'Tal' }, answer_key: 'a', solution: null }))).toEqual(['stem.sv']);
    expect(paths([a], question({ stem: both('{{a}}'), answer_key: null, solution: null }))).toEqual(['answerKey']);
    expect(paths([a], question({ type: 'mc' }))).toEqual(['variables']);
  });
});

describe('drawValues and fillQuestion', () => {
  it('draws every allowed value and never an excluded one', () => {
    const variable = { name: 'n', min: -0.2, max: 0.2, step: 0.1, exclude: [0] };
    const drawn = Array.from({ length: 100 }, (_, i) => drawValues([variable], () => i / 100).get('n'));
    expect([...new Set(drawn)]).toEqual([-0.2, -0.1, 0.1, 0.2]);
  });

  it('fills the text, the key and the solution with the same numbers, with a decimal comma in Swedish', () => {
    const q = question({ stem: both('Cost \\$5: ${{a}} \\cdot {{b}}$ or {{b}}?') });
    expect(fillQuestion(q, new Map([['a', 3], ['b', 0.1]]))).toEqual({
      stem: { en: 'Cost \\$5: $3 \\cdot 0.1$ or 0.1?', sv: 'Cost \\$5: $3 \\cdot 0{,}1$ or 0,1?' },
      answer_key: 0.3,
      symbolic_form: null,
      solution: { en: '$3 \\cdot 0.1 = 0.3$', sv: '$3 \\cdot 0{,}1 = 0{,}3$' },
    });
  });

  it('fills a symbolic key in brackets, and keeps LaTeX braces around a placeholder', () => {
    const q = question({ type: 'symbolic', stem: both('$\\frac{{{a}}}{x}$'), answer_key: 'a/x', symbolic_form: 'a*x^-1', solution: null });
    expect(fillQuestion(q, new Map([['a', -3]]))).toEqual({
      stem: both('$\\frac{-3}{x}$'), answer_key: '(-3)/x', symbolic_form: '(-3)*x^-1', solution: null,
    });
  });
});

describe('missingForPublish', () => {
  const row: QuestionPackRow = { ...question(), units: null, rubric: null, options: null, variables: [a, b], in_exercise: false };

  it('lets an exam question with valid variables through, and names a definition some drawn value breaks', () => {
    expect(missingForPublish(row)).toEqual([]);
    expect(missingForPublish({ ...row, answer_key: 'a/(b - 0.3)', tolerance: '0.1' })).toEqual(['variables']);
  });

  it('refuses variables in an exercise until LRN-04c, and leaves an exercise without them alone', () => {
    expect(missingForPublish({ ...row, in_exercise: true })).toEqual(['examOnly']);
    expect(missingForPublish({ ...row, answer_key: 4, variables: null, in_exercise: true })).toEqual([]);
  });
});
