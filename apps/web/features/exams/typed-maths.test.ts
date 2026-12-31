import { readFileSync } from 'node:fs';
import { renderInline } from '@qmath/render';
import { describe, expect, it } from 'vitest';
import { examMessages } from './messages';
import { hintFor, readTyped, toGraderText, UNITS } from './typed-maths';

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
    // It is sent letter by letter, and what is drawn can be pasted back, except a base.
    expect(toGraderText(typed)).toBe(typed);
    if (!latex.includes('_')) expect(readTyped(toGraderText(latex))).toEqual({ latex: expect.any(String) });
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

// The third column is what `parse` of the grader returned for the second (SymPy 1.14.0, 2026-12-31), as in the table of readTyped.
describe('toGraderText', () => {
  it.each([
    // LaTeX
    ['\\frac{x^{2}}{2}+C', 'x^2/2+C', 'C + x**2/2'],
    ['\\frac{1}{2x}', '1/(2*x)', '1/(2*x)'],
    ['\\dfrac{x+1}{x-1}', '(x+1)/(x-1)', '(x + 1)/(x - 1)'],
    ['\\frac{\\frac{1}{2}}{\\frac{x}{3}}', '1/2/(x/3)', '3/(2*x)'],
    ['\\frac{1}{1+\\frac{1}{x}}', '1/(1+1/x)', '1/(1 + 1/x)'],
    ['\\frac{-x}{2}', '(-x)/2', '-x/2'],
    ['\\frac{a}{b}\\frac{c}{d}', 'a/b*c/d', 'a*c/(b*d)'],
    ['1/\\frac{1}{2}', '1/(1/2)', '2'],
    ['\\frac12', '1/2', '1/2'],
    ['2\\frac{x}{3}', '2*x/3', '2*x/3'],
    ['\\sqrt{2}x', 'sqrt(2)*x', 'sqrt(2)*x'],
    ['\\sqrt2', 'sqrt(2)', 'sqrt(2)'],
    ['\\sqrt[3]{x}', 'x^(1/3)', 'x**(1/3)'],
    ['\\sqrt[4]{x+1}', '(x+1)^(1/4)', '(x + 1)**(1/4)'],
    ['\\sqrt{x}^{2}', 'sqrt(x)^2', 'x'],
    ['e^{-x}', 'e^(-x)', 'exp(-x)'],
    ['{e}^{x}', 'e^x', 'exp(x)'],
    ['2^{x^{2}}', '2^(x^2)', '2**(x**2)'],
    ['xe^{2x}', 'x*e^(2*x)', 'x*exp(2*x)'],
    ['\\left(x+1\\right)^{2}', '(x+1)^2', '(x + 1)**2'],
    ['2\\cdot x\\times y', '2*x*y', '2*x*y'],
    ['\\frac{xy}{2\\pi r}', 'x*y/(2*pi*r)', 'x*y/(2*pi*r)'],
    ['\\left|x\\right|+|y|\\cdot\\pi', 'abs(x)+abs(y)*pi', 'Abs(x) + pi*Abs(y)'],
    ['\\ln\\left|x\\right|+C', 'ln(abs(x))+C', 'C + log(Abs(x))'],
    ['\\sin^2 x+\\cos^{2}(x)', 'sin(x)^2+cos(x)^2', 'sin(x)**2 + cos(x)**2'],
    ['\\sin\\left(x\\right)^{2}', 'sin(x)^2', 'sin(x)**2'],
    ['\\sin^{2}{\\left(2 x \\right)}', 'sin(2*x)^2', 'sin(2*x)**2'],
    ['\\sin x\\cos x', 'sin(x)*cos(x)', 'sin(x)*cos(x)'],
    ['\\sin 2\\pi x', 'sin(2*pi*x)', 'sin(2*pi*x)'],
    ['\\sin\\frac{x}{2}', 'sin(x/2)', 'sin(x/2)'],
    ['\\ln\\sin x', 'ln(sin(x))', 'log(sin(x))'],
    ['x\\,\\arctan x', 'x*arctan(x)', 'x*atan(x)'],
    ['\\frac{sin(x)}{pi}', 'sin(x)/pi', 'sin(x)/pi'],
    ['2{,}5x', '2.5*x', '2.5*x'],
    ['\\frac{2,5}{3}', '2,5/3', '0.83333...'],
    ['$x^2$', 'x^2', 'x**2'],
    ['$$ \\frac{1}{2} $$', '1/2', '1/2'],
    ['$xy$', 'x*y', 'x*y'],
    ['re^{x}+Ce^{x}', 'r*e^x+C*e^x', 'C*exp(x) + r*exp(x)'],
    ['\\frac{√3}{2}', 'sqrt(3)/2', 'sqrt(3)/2'],
    ['\\frac{1}{√(x+1)}√{12}', '1/sqrt(x+1)*sqrt(12)', '2*sqrt(3)/sqrt(x + 1)'],
    ['x\\cdot√12\\cdot√\\pi', 'x*sqrt(12)*sqrt(pi)', '2*sqrt(3)*sqrt(pi)*x'],
    ['\\sqrt(x+1)', 'sqrt(x+1)', 'sqrt(x + 1)'],
    ['\\sqrt[3]{2\\pi}', '(2*pi)^(1/3)', '2**(1/3)*pi**(1/3)'],
    ['1.5e^{3}', '1.5*e^3', '1.5*exp(3)'],
    ['\\ln 2\\pi+\\sin\\pi x', 'ln(2*pi)+sin(pi*x)', 'sin(pi*x) + log(2*pi)'],
    ['2\\left|x\\right|-3', '2*abs(x)-3', '2*Abs(x) - 3'],
    ['x\\ln|x|-x', 'x*ln(abs(x))-x', 'x*log(Abs(x)) - x'],
    ['2(|x|)-\\pi', '2*(abs(x))-pi', '2*Abs(x) - pi'],
    // plain text
    ['√2', 'sqrt(2)', 'sqrt(2)'],
    ['√(x+1)', 'sqrt(x+1)', 'sqrt(x + 1)'],
    ['√(√2+x⁴)', 'sqrt(sqrt(2)+x^4)', 'sqrt(x**4 + sqrt(2))'],
    ['√2,5', 'sqrt(2,5)', '1.5811...'],
    ['2√3/2', '2sqrt(3)/2', 'sqrt(3)'],
    ['1/√π', '1/sqrt(π)', '1/sqrt(pi)'],
    ['x√2', 'x sqrt(2)', 'sqrt(2)*x'],
    ['x^2 √3', 'x^2 sqrt(3)', 'sqrt(3)*x**2'],
    ['√(2)x', 'sqrt(2)x', 'sqrt(2)*x'],
    ['sin^2(x)', 'sin(x)^2', 'sin(x)**2'],
    ['sin²(x)', 'sin(x)^2', 'sin(x)**2'],
    ['1-2sin^2(x)cos⁴(2x)', '1-2sin(x)^2 cos(2x)^4', '-2*sin(x)**2*cos(2*x)**4 + 1'],
    ['x^2 ln^2(x)', 'x^2 ln(x)^2', 'x**2*log(x)**2'],
    ['x⁴', 'x^4', 'x**4'],
    ['x¹²', 'x^12', 'x**12'],
    ['2x⁴y+x²', '2x^4 y+x²', '2*x**4*y + x**2'],
    ['x⁴e^x', 'x^4 e^x', 'x**4*exp(x)'],
    ['e^(2x)sin^2(x)', 'e^(2x)sin(x)^2', 'exp(2*x)*sin(x)**2'],
    ['e^(-x)cos²(x)', 'e^(-x)cos(x)^2', 'exp(-x)*cos(x)**2'],
    ['e^(2x)√x', 'e^(2x)sqrt(x)', 'sqrt(x)*exp(2*x)'],
    ['x⁴ ln x', 'x^4 ln x', 'x**4*log(x)'],
  ])('%s becomes %s', (typed, sent) => {
    expect(toGraderText(typed)).toBe(sent);
    expect(readTyped(sent)).toEqual({ latex: expect.any(String) });
    expect(toGraderText(sent)).toBe(sent);
  });

  it.each([' x ', '1;2|3;4', '1;2,5|-3;x^2(x+1)', '1|2|3', 'x^2(x+1)', '|x|', 'xy', 'sqrt', 'x+', ''])('leaves %j as it is, letter by letter', (typed) => {
    expect(toGraderText(typed)).toBe(typed);
  });

  // Two readings, or none.
  it.each([
    ['\\sin^{-1} x', '\\sin'], ['\\sin^{-1}(x)', '\\sin'], ['\\sin^{n} x', '\\sin'],
    ['\\frac{1}{2', '\\frac'], ['\\frac{1}', '\\frac'], ['\\frac{1}{2}}', '\\frac'], ['\\frac{}{2}', '\\frac'], ['{}', '{'],
    ['2\\frac{1}{2}', '\\frac'], ['\\frac12x', '\\frac12'], ['\\sqrt2x', '\\sqrt2'], ['1/2\\pi', '\\pi'],
    ['\\frac{1 000}{3}', '\\frac'], ['\\frac{10{,}000}{3}', '\\frac'], ['\\frac{x 2}{3}', '\\frac'], ['x^23+\\pi', '\\pi'], ['x^{2}^{3}', '{'], ['{x+1}y', '{'],
    ['\\sin x/2', '\\sin'], ['\\sin x^2', '\\sin'], ['\\sin x e^{x}', '\\sin'], ['\\sin x(x+1)', '\\sin'], ['\\sin 2\\cos x', '\\sin'], ['\\ln 2\\sqrt{x}', '\\ln'], ['\\ln\\sin x\\cos x', '\\ln'],
    ['\\ln\\pi x', '\\ln'], ['\\pi^{x}\\ln\\pi\\,x', '\\pi'], ['\\lg 2\\pi x', '\\lg'], ['1.5e-3\\cdot x^{2}', '\\cdot'], ['\\frac{2E+3}{x}', '\\frac'],
    ['\\sqrt[3]{-8}', '\\sqrt'], ['\\sqrt[3]{(-8)}', '\\sqrt'], ['\\sqrt[3]{1-\\pi}', '\\sqrt'], ['\\sqrt[3]{\\cos\\pi}', '\\sqrt'], ['\\sqrt[3]{\\ln 0.5}', '\\sqrt'], ['|x|y|z|\\pi', '|'],
    ['\\frac{√2x}{3}', '\\frac'], ['\\frac{x³√2}{3}', '\\frac'], ['\\frac{e^2√x}{3}', '\\frac'], ['\\frac{√(x)^2}{3}', '\\frac'], ['\\frac{⁴}{3}', '\\frac'], ['{$x$}', '{'],
    // Rows and cells of a matrix.
    ['\\frac{1}{2};3', '\\frac'], ['\\frac{1}{2}|3', '\\frac'], ['\\frac{1}{2}|3|4', '\\frac'], ['1|2|-\\sqrt{3}', '|'], ['\\frac{1}{2}|0|-\\frac{1}{2}', '\\frac'], ['\\pi|2|+1', '\\pi'],
    ['√', '√'], ['√2x', '√'], ['√2 x', '√'], ['√x^2', '√'], ['√(x+1)²', '√'], ['√-1', '√'], ['³√8', '√'], ['x³√2', '√'], ['1/2√3', '√'], ['e^2√x', '√'], ['sin x√2', '√'], ['√2+√2x', '√'],
    ['sin^2 x', 'sin^2'], ['sin^2(x)^2', 'sin^2'], ['exp^2(x)', 'exp^2'], ['1/2 sin^2(x)', 'sin^2'], ['sin x cos^2(x)', 'cos^2'], ['sin⁻¹(x)', '⁻'],
    ['x⁴5', '⁴'], ['x⁴^2', '⁴'], ['x⁻¹', '⁻'], ['⁴', '⁴'], ['1/x⁴y', '⁴'], ['1/2x⁴', '⁴'], ['x⁴ sin x cos x', '⁴'], ['x⁴ ln x/4', '⁴'],
  ])('leaves %s as it is, because of %s', (typed, unreadable) => {
    expect(toGraderText(typed)).toBe(typed);
    expect(readTyped(typed)).toEqual({ unreadable });
  });

  it.each([
    ['\\frac{1}{2}+\\foo', '\\foo'], ['\\frac{\\alpha}{2}', '\\alpha'], ['\\frac{sinx}{2}', 'sinx'], ['\\frac{x2}{3}', 'x2'], ['\\frac{dy}{dx}', 'dy'],
    ['\\frac{1}{2}sec(x)', 'sec'], ['\\frac{1}{2} or \\frac{1}{3}', 'or'], ['y=\\frac{1}{2}', '='], ['x_{1}', '_'], ['\\{1\\}', '\\'],
    ['\\frac{Pi}{2}', 'Pi'], ['\\frac{Ln(x)}{x}', 'Ln'], ['\\frac{Sin(x)}{x}', 'Sin'], ['\\frac{sgn(x)}{2}', 'sgn'], ['\\frac{erf(x)}{2}', 'erf'], ['\\frac{Re(z)}{2}', 'Re'],
    ['\\frac{𝑥^2}{2}', '𝑥'], ['\\frac{1}{2} 🙂', '🙂'],
  ])('keeps the unknown part of %s, so that %s is named', (typed, unreadable) => {
    const once = toGraderText(typed);
    expect(readTyped(once)).toEqual({ unreadable });
    expect(toGraderText(once)).toBe(once);
    expect(once).not.toMatch(/[\ud800-\udfff]/u);
  });

  it.each([
    ['√2x', 'twoWays'], ['\\sin x/2', 'twoWays'], ['2\\frac{1}{2}', 'twoWays'], ['x^23+\\pi', 'twoWays'], ['1.5e-3\\cdot x', 'twoWays'],
    ['\\sin^{-1} x', 'sin'], ['cos^-1(x)', 'cos'], ['tan^(-1)(x)', 'tan'], ['sin⁻¹(x)', 'sin'],
    ['\\frac{1', 'halfTyped'], ['\\frac{1}', 'halfTyped'], ['\\frac{x^{2', 'halfTyped'], ['\\frac{1}{2}\\sin', 'halfTyped'], ['2*√', 'halfTyped'], ['\\frac{√', 'halfTyped'], ['\\sin^{-1', 'halfTyped'],
    ['xy', undefined], ['\\foo', undefined], ['\\frac{1}{2}}', undefined], ['\\frac{}{2}', undefined], ['\\frac{1 000}{2}', undefined], ['sinh^-1(x)', undefined],
  ] as const)('gives for %s the hint %s, and never an answer', (typed, hint) => {
    expect(hintFor(typed)).toBe(hint);
    expect(readTyped(toGraderText(typed)) ?? {}).not.toHaveProperty('latex');
  });

  // What the hint "use brackets" asks for.
  it.each([
    ['√(2x)', 'sqrt(2x)'], ['√(2)x', 'sqrt(2)x'], ['\\sin(x)/2', 'sin(x)/2'], ['\\sin(x^2)', 'sin(x^2)'], ['2(\\frac{1}{2})', '2*(1/2)'], ['\\sqrt(2x)', 'sqrt(2*x)'], ['\\ln(\\pi)x', 'ln(pi)*x'], ['x³(√2)', 'x³(sqrt(2))'],
  ])('reads %s, with brackets', (typed, sent) => {
    expect(toGraderText(typed)).toBe(sent);
  });

  it('is silent while something is still to come', () => {
    for (const typed of ['\\frac{1}{2}+', '√(x+1', 'sin^2(x']) expect(readTyped(toGraderText(typed))).toBeUndefined();
  });

  it('reads a long text that becomes short enough', () => {
    expect(toGraderText(`${'\\left(x\\right)+'.repeat(200)}1`)).toBe(`${'(x)+'.repeat(200)}1`);
  });

  it('leaves a very deep text as it is', () => {
    for (const typed of [`${'{'.repeat(2000)}x`, `${'√('.repeat(600)}x${')'.repeat(600)}`, `${'('.repeat(2000)}√2`, `${'√2+'.repeat(3000)}1`, `\\pi+${'ln 1'.repeat(1600)}`, `\\pi+${'\\ln '.repeat(1500)}x`]) expect(toGraderText(typed)).toBe(typed);
  });
});
