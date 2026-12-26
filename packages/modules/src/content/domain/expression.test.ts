import { describe, expect, it } from 'vitest';
import { parseExpression, substitute } from './expression.js';

const values = new Map([['a', -3], ['b', 0.5]]);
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
    ['ln(e) + cos(pi)', 0],
    ['sin(pi)', 0],
    ['sqrt(16) + abs(a)', 7],
  ])('reads %s as the SymPy grader does', (source, result) => {
    expect(run(source)).toBeCloseTo(result, 12);
  });

  it.each([
    ['1/0'], ['1/(1/0)'], ['0^-1'], ['(1/0)^0'], ['log(0)'], ['ln(a)'], ['sqrt(a)'], ['log(8, 1)'], ['asin(2)'], ['tan(pi/2)'],
    ['1/sin(pi)'], ['1/(0.1 + 0.2 - 0.3)'], ['a^b'], ['10^400'],
  ])('finds %s undefined', (source) => {
    expect(() => run(source)).toThrow('Undefined');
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
