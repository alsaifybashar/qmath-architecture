import { readFileSync } from 'node:fs';
import { renderInline } from '@qmath/render';
import { describe, expect, it } from 'vitest';
import { examMessages } from './messages';
import { readTyped, UNITS } from './typed-maths';

// The second column is what `parse` in services/grader/api/grade.py returned for the text (SymPy 1.14.0, 2026-12-26). When
// the grader changes, run it again: `parse(text, FUNCTIONS, True)`. The "guide" rows are the table of what works and what does
// not in docs/operations/authoring-guide.md; it also lists 1/2x and e^2x, which the grader reads and people can misread.
describe('readTyped', () => {
  it.each([
    // guide
    ['2x', '2*x', '2 x'],
    ['2*x', '2*x', '2 x'],
    ['2·x', '2*x', '2 x'],
    ['2×x', '2*x', '2 x'],
    ['x(x+1)', 'x*(x + 1)', 'x \\cdot \\left(x + 1\\right)'],
    ['x*y', 'x*y', 'x \\cdot y'],
    ['x^2', 'x**2', 'x^{2}'],
    ['x²', 'x**2', 'x^{2}'],
    ['x³', 'x**3', 'x^{3}'],
    ['sin(x)^2', 'sin(x)**2', '\\left(\\sin\\left(x\\right)\\right)^{2}'],
    ['sqrt(2)', 'sqrt(2)', '\\sqrt{2}'],
    ['1/2', '1/2', '\\frac{1}{2}'],
    ['0.5', '0.5', '0.5'],
    ['0,5', '0.5', '0.5'],
    ['pi', 'pi', '\\pi'],
    ['π', 'pi', '\\pi'],
    ['2πr', '2*pi*r', '2 \\pi \\cdot r'],
    ['e^x', 'exp(x)', 'e^{x}'],
    ['exp(x)', 'exp(x)', 'e^{x}'],
    ['x-1', 'x - 1', 'x - 1'],
    ['x−1', 'x - 1', 'x - 1'],
    ['ln(x)', 'log(x)', '\\ln\\left(x\\right)'],
    ['log(x)', 'log(x)', '\\ln\\left(x\\right)'],
    ['abs(x)', 'Abs(x)', '\\left|x\\right|'],
    ['e^(2x)', 'exp(2*x)', 'e^{2 x}'],
    ['e^2*x', 'x*exp(2)', 'e^{2} \\cdot x'],
    ['e^2x', 'x*exp(2)', 'e^{2} \\cdot x'],
    ['x^2*e^x', 'x**2*exp(x)', 'x^{2} \\cdot e^{x}'],
    ['x^2 e^x', 'x**2*exp(x)', 'x^{2} \\cdot e^{x}'],
    ['10000', '10000', '10000'],
    ['10 000', '0', '10 \\cdot 0'],
    ['1/(2x)', '1/(2*x)', '\\frac{1}{2 x}'],
    ['1/2*x', 'x/2', '\\frac{1}{2} \\cdot x'],
    ['1/2x', 'x/2', '\\frac{1}{2} \\cdot x'],
    ['x^(1/2)', 'sqrt(x)', 'x^{\\frac{1}{2}}'],
    ['(x^3)/2', 'x**3/2', '\\frac{x^{3}}{2}'],
    ['x^2/2', 'x**2/2', '\\frac{x^{2}}{2}'],
    ['x^1/2', 'x/2', '\\frac{x^{1}}{2}'],
    ['x^3/2', 'x**3/2', '\\frac{x^{3}}{2}'],
    ['e^x/2', 'exp(x)/2', '\\frac{e^{x}}{2}'],
    ['3', '3', '3'],
    // more rules
    ['x*y pi', 'pi*x*y', 'x \\cdot y \\cdot \\pi'],
    ['log(8, 2)', '3', '\\log_{2}\\left(8\\right)'],
    ['ln(8, 2)', '3', '\\log_{2}\\left(8\\right)'],
    ['2^3^2', '512', '2^{3^{2}}'],
    ['-x^2', '-x**2', '-x^{2}'],
    ['(-2)^2', '4', '\\left(-2\\right)^{2}'],
    ['2^-x', '2**(-x)', '2^{-x}'],
    ['x-(-2)', 'x + 2', 'x - \\left(-2\\right)'],
    ['x-(y-1)', 'x - y + 1', 'x - \\left(y - 1\\right)'],
    ['x²3', '3*x**2', 'x^{2} \\cdot 3'],
    ['x²³', 'x**23', 'x^{23}'],
    ['1,5e-3*x', '0.0015*x', '1.5 \\cdot 10^{-3} \\cdot x'],
    ['2(x+1)', '2*x + 2', '2 \\left(x + 1\\right)'],
    ['2*3', '6', '2 \\cdot 3'],
    ['x/2/y', 'x/(2*y)', '\\frac{\\frac{x}{2}}{y}'],
    ['.5x', '0.5*x', '0.5 x'],
    ['sin 2x', 'sin(2*x)', '\\sin\\left(2 x\\right)'],
    ['sin x/2', 'sin(x)/2', '\\frac{\\sin\\left(x\\right)}{2}'],
    ['sin x cos x', 'sin(x*cos(x))', '\\sin\\left(x \\cdot \\cos\\left(x\\right)\\right)'],
    ['asin(x)', 'asin(x)', '\\arcsin\\left(x\\right)'],
    ['x**2', 'x**2', 'x^{2}'],
    ['sqrt(x)^2', 'x', '\\left(\\sqrt{x}\\right)^{2}'],
    ['(x+1)^2x', 'x*(x + 1)**2', '\\left(x + 1\\right)^{2} \\cdot x'],
    ['f(x)', 'f*x', 'f \\cdot x'],
    ['arcsin(x)', 'asin(x)', '\\arcsin\\left(x\\right)'],
    ['arccos(x)', 'acos(x)', '\\arccos\\left(x\\right)'],
    ['arctan(x)', 'atan(x)', '\\arctan\\left(x\\right)'],
    ['arctan 2x', 'atan(2*x)', '\\arctan\\left(2 x\\right)'],
    ['cot(x)', 'cot(x)', '\\cot\\left(x\\right)'],
    ['cot x^2', 'cot(x**2)', '\\cot\\left(x^{2}\\right)'],
    ['lg(x)', 'log(x)/log(10)', '\\lg\\left(x\\right)'],
    ['lg 2x', 'log(2*x)/log(10)', '\\lg\\left(2 x\\right)'],
    ['lg(2,5)', '0.39794...', '\\lg\\left(2.5\\right)'],
  ])('%s is read as %s', (typed, _grader, latex) => {
    expect(readTyped(typed)).toEqual({ latex });
  });

  // The grader raises PARSE_ERROR for each of these.
  it.each([
    // guide
    ['xy', 'xy'],
    ['x2', 'x2'],
    ['ln2', 'ln2'],
    ['sin x cos^2 x', 'cos^2'],
    ['sin x cos²x', 'cos²'],
    ['x ln x ln^2 x', 'ln^2'],
    ['sqrt sin^2 x', 'sin^2'],
    ['ln cos^2(x)', 'cos^2'],
    ['exp exp^2', 'exp^2'],
    ['2ln2', 'ln2'],
    ['pi2', 'pi2'],
    ['sin^2(x)', 'sin^2'],
    ['sin²(x)', 'sin²'],
    ['x⁴', '⁴'],
    ['√2', '√'],
    ['\\frac{1}{2}', '\\frac'],
    ['pir', 'pir'],
    ['sinx', 'sinx'],
    ['|x|', '|'],
    ['x = 3', '='],
    ['x > 3', '>'],
    // more rules
    ['2 or 3', 'or'],
    ['x²^3', '²'],
    ['x)', ')'],
    ['()', '()'],
    ['sin(1, 2)', ','],
    ['log(1, 2, 3)', ','],
    ['x*/2', '/'],
    ['sin*2', 'sin*'],
    ['007', '007'],
    ['två', 'två'],
    ['x+1)*2', ')'],
    ['2^*3', '*'],
    ['lg(8, 2)', ','],
    ['cot^2(x)', 'cot^2'],
    ['arctanx', 'arctanx'],
    ['arccot(x)', 'arccot'],
    ['lg2', 'lg2'],
    ['1//2', '//'],
    ['1/ /2', '/ /'],
    ['exp(exp)', 'exp)'],
  ])('%s cannot be read, because of %s', (typed, unreadable) => {
    expect(readTyped(typed)).toEqual({ unreadable });
  });

  it.each(['', ' ', 'x^', 'x+', '1/', '-', '(', '2(x', 'sin', 'sin(', 'sq', 'arc', 'exp exp', '2ab', 'log(8,', 'sin^'])('says nothing about the half-typed %j', (typed) => {
    expect(readTyped(typed)).toBeUndefined();
  });

  // The grader reads these, but in a way that is not drawn here: sin**2 x as sin(x)^2.
  it.each(['sin**2 x', 'log(8,)', 'sqrt 2**x'])('shows nothing for %s, whose reading is not drawn', (typed) => {
    expect(readTyped(typed)).toBeUndefined();
  });

  // The grader raises PARSE_ERROR for each of these: SymPy closes the bracket that it adds after the function too early.
  it.each([
    'exp exp -2', 'lg x**2', 'arctan x cot x + 1',
    'sin x cos x + 1', 'sin x(y+1)', 'sin x^-2',
    'sin x**2', 'ln x**2', 'sqrt x**2', 'abs x**2', 'exp x**2', 'cos 2x**2', '1/sin x**2', '2*sin x**2', 'sin e**x', 'sin pi**2', 'sin x^y**2',
  ])('draws nothing for %s, which the grader refuses', (typed) => {
    expect(readTyped(typed)).toBeUndefined();
  });

  it.each([
    ['sin x^2', '\\sin\\left(x^{2}\\right)'],
    ['sin x²', '\\sin\\left(x^{2}\\right)'],
    ['sin(x**2)', '\\sin\\left(x^{2}\\right)'],
    ['x**2 sin x', 'x^{2} \\cdot \\sin\\left(x\\right)'],
  ])('still draws %s, which the grader reads', (typed, latex) => {
    expect(readTyped(typed)).toEqual({ latex });
  });

  it('draws every function of the grader', () => {
    const source = readFileSync(new URL('../../../../services/grader/api/grade.py', import.meta.url), 'utf8');
    const names = [...source.matchAll(/^FUNCTIONS (?:= \{.*?in \(([^)]*)\)|\|= \{(.*?)\}$)/gms)].flatMap(([, a, b]) => [...(a ?? b ?? '').matchAll(/"(\w+)"/g)].map(([, name = '']) => name));
    expect(names).toEqual(expect.arrayContaining(['sin', 'arctan', 'lg', 'pi']));
    for (const name of names) expect([name, readTyped(`${name}(x)`)]).toEqual([name, { latex: expect.any(String) }]);
  });

  it('knows the units of the grader, and never says that one after a number cannot be read', () => {
    const source = readFileSync(new URL('../../../../services/grader/api/grade.py', import.meta.url), 'utf8');
    const names = [...(/^UNITS = \{([^}]+)\}/m.exec(source)?.[1] ?? '').matchAll(/"(\w+)":/g)].map(([, name = '']) => name);
    expect(names.filter((name) => name.length > 1).sort()).toEqual([...UNITS].sort());
    for (const typed of [...names.map((name) => `9,81 ${name}`), '5kg', '5 kg m/s^2', '90 km/h', '1/2 cm²']) expect(readTyped(typed) ?? {}).not.toHaveProperty('unreadable');
    expect(readTyped('500 cm')).toBeUndefined();
    expect(readTyped('500 cm = x')).toEqual({ unreadable: '=' });
    expect(readTyped('kg')).toEqual({ unreadable: 'kg' });
  });

  it('shows nothing for a very long or deep answer', () => {
    expect(readTyped(`${'x+'.repeat(300)}x`)).toBeUndefined();
    expect(readTyped(`${'('.repeat(30)}x${')'.repeat(30)}`)).toBeUndefined();
  });

  it('is drawn without an error, with a decimal comma in Swedish', () => {
    const draw = (locale: 'en' | 'sv', typed: string) => {
      const reading = readTyped(typed);
      return renderInline(examMessages(locale).readFormula(reading && 'latex' in reading ? reading.latex : ''));
    };
    for (const typed of ['1/2x', 'lg(x)+cot(x)', 'log(8, 2)*abs(x)', 'sqrt(sin(x)^2)/e^-x', '1,5e-3π']) {
      expect(draw('en', typed)).toMatch(/^Read as <span class="katex">/);
      expect(draw('sv', typed)).toMatch(/^Läses som <span class="katex">/);
      expect(draw('en', typed) + draw('sv', typed)).not.toMatch(/katex-error|\$/);
    }
    expect(draw('en', '2,5x')).toContain('<mn>2.5</mn>');
    expect(draw('sv', '2.5x')).toContain('<mn>2,5</mn>');
  });
});
