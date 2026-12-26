import { describe, expect, it } from 'vitest';
import { parseExpression, substitute } from './expression.js';
import { decimal, fromNumber, toFloat } from './number.js';

const values = new Map([['a', fromNumber(-3)], ['b', fromNumber(0.5)], ['z', fromNumber(0)]]);
const run = (source: string) => parseExpression(source, (name) => values.has(name)).evaluate(values);

describe('parseExpression', () => {
  it.each([
    ['2 + 3*4', 14],
    ['10 - 3 - 2', 5],
    ['12 / 3 / 2', 2],
    ['-2^2', -4],
    ['2^3^2', 512],
    ['2**-1', 0.5],
    ['a^2 + b', 9.5],
    ['-(a - 1) * 2', 8],
    ['1.5e2', 150],
    ['log(8, 2)', 3],
    ['lg(1000) + arctan(1)*4/pi + arcsin(0) + arccos(1)', 4], ['cot(pi/4)', 1], ['ln(e) + cos(pi)', 0],
    ['sin(pi)', 0],
    ['sqrt(16) + abs(a)', 7],
  ])('reads %s as the SymPy grader does', (source, result) => {
    const value = run(source);
    expect(value && toFloat(value).value).toBeCloseTo(result, 12);
  });

  it.each([
    ['0.1 + 0.2', '0.3'], ['1000.1 - 1000', '0.1'], ['100000^2 - (100000 - 0.01)*(100000 + 0.01)', '0.0001'],
    ['(-29)^13', '-10260628712958602189'], ['2^-3', '0.125'], ['1/3*3', '1'], ['0 * a', '0'], ['1.5e-3', '0.0015'],
  ])('calculates %s exactly', (source, text) => {
    expect(decimal(run(source) ?? fromNumber(NaN), 0)).toBe(text);
  });

  it.each(['1/3', 'sqrt(2)', 'sin(pi)', 'pi', '0.0000001'])('never calls %s exact with six decimals', (source) => {
    expect(decimal(run(source) ?? fromNumber(0), 0)).toBeUndefined();
  });

  it.each([
    ['1/0'], ['1/(1/0)'], ['0^-1'], ['(1/0)^0'], ['log(0)'], ['ln(a)'], ['sqrt(a)'], ['log(8, 1)'], ['asin(2)'], ['tan(pi/2)'],
    ['1/sin(pi)'], ['1/(0.1 + 0.2 - 0.3)'], ['a^b'], ['10^400'], ['1e400'], ['(-1)^1e9'],
    ['log(8, z)'], ['1/sin(500*pi)'], ['cot(0)'], ['cot(pi)'], ['arcsin(2)'], ['lg(z)'], ['1/(sqrt(2)^2 - 2)'], ['1/(exp(1) - e)'], ['ln(sin(pi))'], ['0^(sin(pi))'], ['z^-1'], ['tan(501*pi/2)'],
  ])('finds %s undefined', (source) => {
    expect(run(source)).toBeUndefined();
  });

  it.each([
    [''], ['2a'], ['a b'], ['a('], ['(a'], ['a)'], ['a +'], ['* a'], ['c'], ['x2'], ['sin a'], ['sin(1, 2)'], ['2,5'], ['a; b'], ['a.b'], ['constructor'],
    ['toString()'], ['[1]'], [`${'('.repeat(200)}1`],
  ])('refuses %j', (source) => {
    expect(() => run(source)).toThrow();
  });
});

it('substitutes values in brackets, leaving functions, exponents and free symbols alone', () => {
  expect(substitute('a*x^2 + b*exp(a) - 1e5', new Map([['a', -3], ['b', 0.5], ['e', 9]]))).toBe('(-3)*x^2 + (0.5)*exp((-3)) - 1e5');
});
