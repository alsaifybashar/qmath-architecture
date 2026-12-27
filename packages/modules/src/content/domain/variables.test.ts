import { renderMarkdown } from '@qmath/render';
import { describe, expect, it, vi } from 'vitest';
import type * as Expressions from './expression.js';
import { missingForPublish, type QuestionPackRow } from './question.js';
import { drawValues, fillQuestion, variableErrors, type VariableQuestion } from './variables.js';

/** Characters of expressions that were evaluated: the work that `variableErrors` limits. */
let work = 0;
vi.mock('./expression.js', async (importOriginal) => {
  const original = await importOriginal<typeof Expressions>();
  const parseExpression: typeof original.parseExpression = (source, ...rest) => {
    const { names, evaluate } = original.parseExpression(source, ...rest);
    return { names, evaluate: (values) => ((work += source.length), evaluate(values)) };
  };
  return { ...original, parseExpression };
});

const both = (text: string) => ({ en: text, sv: text });
const question = (over: Partial<VariableQuestion> = {}): VariableQuestion => ({
  type: 'numeric', stem: both('Compute ${{a}} \\cdot {{b}}$.'), answer_key: 'a*b', symbolic_form: null,
  solution: both('${{a}} \\cdot {{b}} = {{a*b}}$'), tolerance: null, units: null, ...over,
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

  it('refuses a tolerance or units on a symbolic question, which the grader would then read as a numeric one', () => {
    const q = question({ type: 'symbolic', stem: both('{{a}}'), answer_key: 'a*x', solution: null });
    expect(variableErrors([a], { ...q, tolerance: '0' })).toEqual([{ path: 'tolerance', message: 'A symbolic question with variables has no tolerance' }]);
    expect(paths([a], { ...q, tolerance: '0.01', units: 'm' })).toEqual(['tolerance', 'units']);
    expect(paths([a], { ...q, units: 'm' })).toEqual(['units']);
    expect(paths([a], question({ stem: both('{{a}}'), answer_key: 'a', solution: null, tolerance: '0.01', units: 'm' }))).toEqual([]);
  });

  it('refuses a key that falls below what a float holds and is multiplied up again', () => {
    const q = question({ stem: both('{{a}}'), answer_key: 'exp(-a)*exp(a/2)*exp(a/2)', solution: null, tolerance: '0.01' });
    expect(paths([{ ...a, min: 2, max: 2 }], q)).toEqual([]);
    expect(paths([{ ...a, min: 800, max: 800 }], q)).toEqual(['answerKey']);
  });

  it('refuses a symbolic key whose digits cancel in the floats of the SymPy grader', () => {
    const q = question({ type: 'symbolic', stem: both('{{a}}'), answer_key: '(a^2 - (a - 0.01)*(a + 0.01))*x', solution: null });
    expect(variableErrors([{ name: 'a', min: 100_000, max: 100_000, step: 1 }], q)).toEqual([{ path: 'answerKey', message: 'Loses too many digits to grade for a = 100000' }]);
    expect(variableErrors([{ name: 'a', min: 1, max: 9, step: 1 }], q)).toEqual([]);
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
    expect(variableErrors([a], q)).toEqual([{ path: 'answerKey', message: 'Needs a larger tolerance: six decimals do not write the answer for a = 3' }]);
    expect(variableErrors([a], { ...q, tolerance: '0.01' })).toEqual([]);
    // The size of the number does not matter, only its decimals.
    expect(paths([{ ...a, min: 3 }], { ...q, answer_key: '100000000/a' })).toEqual(['answerKey']);
    expect(paths([{ ...a, min: 3 }], { ...q, answer_key: '1/a', tolerance: '0.0000001' })).toEqual(['answerKey']);
  });

  it('accepts an exact answer whose terms lose digits in floats, and refuses one with too many digits to compare', () => {
    const q = question({ stem: both('{{a}} - {{b}}'), answer_key: 'a - b', solution: null });
    expect(variableErrors([{ name: 'a', min: 1000.1, max: 1000.9, step: 0.1 }, { name: 'b', min: 1000, max: 1000, step: 1 }], q)).toEqual([]);
    const large = question({ stem: both('$({{a}})^{13}$'), answer_key: 'a^13', solution: null });
    expect(variableErrors([{ name: 'a', min: -29, max: -29, step: 1 }], large)).toEqual([{ path: 'answerKey', message: 'Too many digits to compare exactly for a = -29' }]);
  });

  it('refuses a stem that reads the same for two different answers', () => {
    const sum = question({ stem: both('The sum is {{a+c}}.'), answer_key: 'a*c', solution: null });
    const c = { name: 'c', min: 2, max: 4, step: 1 };
    const [error] = variableErrors([{ ...a, max: 4 }, c], sum);
    expect(error).toEqual({ path: 'stem.en', message: 'Reads the same for a = 2, c = 4 and a = 3, c = 3, but the answers differ' });
    expect(variableErrors([{ ...a, max: 4 }, c], { ...sum, answer_key: '2*(a + c)' })).toEqual([]);
  });

  it('refuses a rounded number in the stem, and in a solution unless the tolerance covers it', () => {
    const q = question({ stem: both('Compute ${{a/7}} \\cdot 7$.'), answer_key: 'a', solution: null });
    expect(paths([a], q)).toEqual(['stem.en', 'stem.sv']);
    expect(paths([a], { ...q, tolerance: '0.1' })).toEqual(['stem.en', 'stem.sv']);
    const solved = question({ stem: both('{{a}}'), answer_key: 'a', solution: both('{{a/7}}') });
    expect(paths([a], solved)).toEqual(['solution.en', 'solution.sv']);
    expect(paths([a], { ...solved, tolerance: '0.01' })).toEqual([]);
  });

  it.each([
    ['{{a*2} {{a}}'], ['{{\\frac{a}{2}}} {{a}}'], ['{a}} {{a}}'], ['{{}} {{a}}'], ['Costs $5 and {{a}}'], ['$x$ and $ {{a}} $'], ['$a\n\n{{a}}$'],
    ['2{{a}}'], ['{{a}}{{a}}'], ['${{a}} {{a}}$'], ['$2 {{a}}$'], ['$2\\,{{a}}$'], ['${2}{{a}}$'], ['${{a}}{2}$'], ['2${{a}}$'], ['2**{{a}}**'],
    ['1.{{a}}'], ['{{a}}.5'], ['{{a}}*{{a}}*{{a}}'], ['\\{{a}}'], ['$x${{a}}'],
  ])('refuses a stem that would show something else than the number: %j', (stem) => {
    expect(paths([a], question({ stem: { en: stem, sv: '{{a}}' }, answer_key: 'a', solution: null }))).toContain('stem.en');
  });

  it.each([
    ['$\\frac{1}{x^{2}} + \\frac{{a}}{2} + \\frac{{{a}}}{2} + \\frac{1}{{a}} + x^{2}\\cdot {{a}}$'], ['\\$5 plus {{a}} kr. ${{a}}$, ({{a}}) and $$\\{{{a}}, 2\\}$$'],
    ['Is {{a}} < 5 and 5 > {{a}}? A & B: 50 %, ~3 or 2^3 = 8!\n\nSecond part - with a dash + more.'], ['$20\\% \\cdot {{a}}$'],
  ])('accepts ordinary maths and text: %j', (stem) => {
    expect(variableErrors([a], question({ stem: both(stem), answer_key: 'a', solution: null }))).toEqual([]);
  });

  it.each([
    // The fault that ended the exceptions for *: two negative numbers lose both of them.
    ['Compute {{a}}*-2 + {{a}}*-4'], ['x*y = {{a}}'], ['**{{a}}**'], ['5 **2 + {{a}}** 2'], ['2 \\* {{a}}'], ['2 &#42; {{a}}'], ['2 &ast; {{a}}'],
    ['{{a}}_1 + b_2'], ['~~2~~ {{a}}'], ['`{{a}}`'], ['a\\_{{a}}'], ['[2 + 5]{{a}}'], ['[x](https://example.org) {{a}}'], ['![x](y) {{a}}'], ['[a]: {{a}}'],
    ['<https://example.org/{{a}}>'], ['<a:$x$> {{a}}'], ['- {{a}}'], ['Compute\n- {{a}} + 5'], ['Compute $5\n- {{a}}$'], ['* {{a}}'], ['+ {{a}}'], ['{{a}}. {{a}}'], ['1) {{a}}'],
    ['# {{a}}'], ['> {{a}}'], ['Compute {{a}}\n---'], ['$$x\n=\n{{a}}$$'], ['|x|{{a}}|\n|-|-|'], ['    {{a}}'], ['Text\n\n\t{{a}}'], [':::question {{a}}\n5\n:::'],
    ['5\u00ad {{a}}'], ['\u202e{{a}} 5'], ['$ {{a}}$ and $5'], ['$5 % {{a}}$'], ['$5 \\phantom{+ {{a}}}$'], ['$\\def\\cdot{+} {{a}} \\cdot 2$'],
  ])('refuses text of which Markdown may hide a part: %j', (stem) => {
    const q = question({ stem: both('{{a}}'), answer_key: 'a', solution: null });
    expect(new Set(paths([a], { ...q, stem: both(stem) }))).toEqual(new Set(['stem.en', 'stem.sv']));
    expect(new Set(paths([a], { ...q, solution: both(stem) }))).toEqual(new Set(['solution.en', 'solution.sv']));
  });

  it('limits the list of excluded values', () => {
    expect(paths([{ ...a, exclude: Array(1_001).fill(3) }])).toEqual(['variables.0.exclude']);
  });

  it('says what to write instead of a *', () => {
    const q = question({ stem: both('Compute {{a}}*-2.'), answer_key: 'a*-2', solution: null });
    expect(variableErrors([a], q)[0]).toEqual({
      path: 'stem.en',
      message: 'Text outside maths cannot hold *; write maths between dollar signs, such as $2 \\cdot 3$, and leave out bold and italics',
    });
  });

  it('checks options and rubric texts as well, which hold no numbers of their own', () => {
    const q = question({ stem: both('{{a}}'), answer_key: 'a', solution: null });
    expect(paths([a], { ...q, options: ['$2 * 3$', '5'], rubric: [{ step: 'Adds $2 + 3$', maxPoints: 1 }] })).toEqual([]);
    expect(paths([a], { ...q, options: ['2*3'], rubric: [{ step: 'Finds 2*3', maxPoints: 1 }] })).toEqual(['options', 'rubric']);
    expect(paths([a], { ...q, options: ['{{a}}'] })).toEqual(['options']);
  });

  it('refuses texts that would take long to read, before it reads them', () => {
    const q = question({ stem: both('{{a}}'), answer_key: 'a', solution: null });
    const from = process.cpuUsage();
    for (const hostile of ['$a'.repeat(1_000_000), '{'.repeat(2_000_000), '{{a}} '.repeat(101)]) {
      expect(paths([a], { ...q, stem: both(hostile), rubric: [hostile] })).toContain('stem.en');
    }
    // The longest that it does read.
    for (const hostile of ['$a'.repeat(4_990), '{'.repeat(9_990), '$a$1'.repeat(2_400), '\n '.repeat(4_900), '<a'.repeat(4_900), '\\'.repeat(9_990), '{ '.repeat(4_900), `$x${'{ '.repeat(4_400)}`, `$x${' '.repeat(8_900)}`]) {
      variableErrors([a], { ...q, stem: both(`${hostile}{{a}}`), rubric: [hostile] });
      variableErrors([a], { ...q, stem: both(`${hostile.slice(0, 9_000)}${'{{a}} + '.repeat(99)}{{a}}$`) });
    }
    expect(process.cpuUsage(from).user / 1e6).toBeLessThan(5);
  }, 60_000);

  it('refuses a Swedish decimal comma put together from two numbers', () => {
    const q = question({ stem: { en: '(1,{{a}})', sv: '(1,{{a}})' }, answer_key: 'a', solution: null });
    expect(paths([a], q)).toEqual(['stem.sv']);
  });

  it('evaluates each expression once per combination and point, and refuses too much work before it starts', () => {
    const wide = [{ ...a, min: 0, max: 99 }, { name: 'c', min: 0, max: 99, step: 1 }];
    const q = question({ type: 'symbolic', stem: both('{{a}} {{c}}'), answer_key: Array(16).fill('sqrt(1+x^2)').join('+'), solution: null });
    // Counted, not timed: a busy machine must not fail it. The time limit below is only a safety net.
    work = 0;
    expect(paths(wide, q)).toEqual([]);
    // 100 * 100 combinations: a key of 191 characters at 12 points, and {{a}} and {{c}} in two languages.
    expect(work).toBe(10_000 * (191 * 12 + 4));
    work = 0;
    expect(paths(wide, { ...q, answer_key: 'sqrt(0-1-x^2)' })).toEqual(['answerKey']);
    // The first faulty combination ends the check.
    expect(work).toBe(13 * 12 + 4);
    work = 0;
    const texts = (Array.from({ length: 100 }, (_, i) => `{{a+c+a+c+a+c+a+c+a+c+${i}}}`).join(' '));
    expect(paths(wide, question({ stem: both('{{a}} {{c}}'), answer_key: 'a', solution: both(texts) }))).toEqual(['variables']);
    expect(work).toBe(0);
  }, 60_000);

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
      stem: { en: 'Cost \\$5: ${3} \\cdot {0.1}$ or 0.1?', sv: 'Cost \\$5: ${3} \\cdot {0{,}1}$ or 0,1?' },
      answer_key: 0.3,
      symbolic_form: null,
      solution: { en: '${3} \\cdot {0.1} = {0.3}$', sv: '${3} \\cdot {0{,}1} = {0{,}3}$' },
    });
  });

  it('fills a symbolic key in brackets, and keeps LaTeX braces around a placeholder', () => {
    const q = question({ type: 'symbolic', stem: both('$\\frac{{{a}}}{x}$'), answer_key: 'a/x', symbolic_form: 'a*x^-1', solution: null });
    expect(fillQuestion(q, new Map([['a', -3]]))).toEqual({
      stem: both('$\\frac{{-3}}{x}$'), answer_key: '(-3)/x', symbolic_form: '(-3)*x^-1', solution: null,
    });
  });
});

describe('a shown number', () => {
  const show = (stem: string, value: number, locale: 'en' | 'sv' = 'en') => fillQuestion(question({ stem: both(stem), answer_key: 'a', solution: null }), new Map([['a', value]])).stem[locale];

  it.each([
    ['${{a}}^2$', '${(-3)}^2$'], ['${{{a}}}^2$', '${{(-3)}}^2$'], ['$x + {{a}}$', '$x + {(-3)}$'], ['$x{{a}}$', '$x{(-3)}$'], ['$|x|{{a}}$', '$|x|{(-3)}$'],
    ['$y = {{a}}x$', '$y = {-3}x$'], ['$x^{{a}}$', '$x^{-3}$'], ['{{a}}^2', '(-3)^2'], ['5 - {{a}}', '5 - (-3)'], ['x{{a}}', 'x(-3)'], ['Is {{a}} odd?', 'Is (-3) odd?'],
    // A power in any notation, also one that no list would name.
    ['{{a}}⁴', '(-3)⁴'], ['{{a}}\\^2', '(-3)\\^2'], ['{{a}}&sup2;', '(-3)&sup2;'], ['{{a}} squared', '(-3) squared'],
    ['${{a}}$⁴', '${(-3)}$⁴'], ['${{a}}⁴$', '${(-3)}⁴$'], ['${{a}}\\hspace{1pt}^2$', '${(-3)}\\hspace{1pt}^2$'],
    ['${{a}}\\mkern1mu^2$', '${(-3)}\\mkern1mu^2$'], ['${{a}}\\color{red}^2$', '${(-3)}\\color{red}^2$'], ['${{a}}{}^2$', '${(-3)}{}^2$'],
    // What stands before it can join it as well.
    ['x⁴{{a}}', 'x⁴(-3)'], ['x² {{a}}', 'x² (-3)'], ['x ${{a}}$', 'x ${(-3)}$'], ['$x\\hspace{1pt}{{a}}$', '$x\\hspace{1pt}{(-3)}$'],
    // Known to be safe.
    ['a = {{a}}, b = 2', 'a = -3, b = 2'], ['({{a}}, {{a}})', '(-3, -3)'], ['$x = {{a}}$.', '$x = {-3}$.'], ['$({{a}})^2$', '$({-3})^2$'],
    ['x${{a}}$', 'x${(-3)}$'], ['${{a}}$', '${-3}$'],
  ])('keeps its meaning in %s when negative', (stem, shown) => {
    expect(show(stem, -3)).toBe(shown);
  });

  it('is one group in maths', () => {
    expect(show('$x^{{a}}$', 12)).toBe('$x^{12}$');
    expect(show('$\\frac{{a}}{2}$', 12)).toBe('$\\frac{12}{2}$');
  });

  it.each(['Pris $x^{{a}}$ och {{a}} kr', '\\$5 plus {{a}} kr', '$$x = {{a}}$$ {{a}}', '$x \\$ {{a}}$ {{a}}'])('has braces around a Swedish comma exactly where the renderer sees maths: %s', (stem) => {
    const html = renderMarkdown(show(stem, 0.5, 'sv')).replace(/<annotation[\s\S]*?<\/annotation>/g, '');
    expect(html).not.toContain('{,}');
    expect(html.match(/katex-error/)).toBeNull();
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
