import { describe, expect, it } from 'vitest';
import { compile, compileExact, ExprError } from '../src/expr.js';

describe('compile', () => {
  it.each([
    ['1 + 2 * 3', {}, 7],
    ['(1 + 2) * 3', {}, 9],
    ['2^3^2', {}, 512],
    ['-x^2', { x: 3 }, -9],
    ['2^-1', {}, 0.5],
    ['a*sin(x) + cos(0)', { a: 2, x: Math.PI / 2 }, 3],
    ['ln(e) + log(100) + sqrt(16)', {}, 7],
    ['1.5e2 / .5', {}, 300],
    ['x*y', { x: 2, y: 4 }, 8],
    ['lg(1000) + arctan(1) + arcsin(1) + arccos(0) + cot(pi/4)', {}, 4 + 1.25 * Math.PI],
  ])('%s', (source, vars, expected) => {
    expect(compile(source, ['x', 'y', 'a'])(vars)).toBeCloseTo(expected);
  });

  it.each(['x +', '(x', 'x)', 'foo(x)', 'z', 'x; alert(1)', 'constructor', 'toString(x)', 'valueOf', 'x $ 2', '', 'x'.repeat(201)])('rejects %j', (source) => {
    expect(() => compile(source, ['x'])).toThrow(ExprError);
  });

  it('yields NaN or Infinity instead of throwing at evaluation', () => {
    expect(compile('1/x', ['x'])({ x: 0 })).toBe(Infinity);
    expect(compile('sqrt(x)', ['x'])({ x: -1 })).toBeNaN();
  });
});

describe('compileExact', () => {
  const at = (fn: string, x: number) => compileExact(fn, ['x'])({ x });

  it.each([
    ['1/x', 0],
    ['sin(x)/x', 0],
    ['atan(1/x)', 0],
    ['1/(1+exp(1/x))', 0],
    ['exp(-1/x^2)', 0],
    ['1/ln(x)', 0],
    ['ln(x)', -1],
    ['ln(x)', 0],
    ['(x-0.7)/(x^2-0.49)', 0.7],
    ['(x-1.1)/(x^2-1.21)', 1.1],
    ['abs(x^2-0.49)/(x^2-0.49)', 0.7],
    ['1/sqrt(x^2-0.49)', 0.7],
    ['(x-0.1-0.2)^-2', 0.3],
    ['(x-0.1-0.2)^-0.5', 0.3],
    ['ln(abs(x-0.1-0.2))', 0.3],
    ['lg(abs(x^2-0.49))', 0.7],
    ['ln(sin(x))', Math.PI],
    ['tan(x)', Math.PI / 2],
    ['cot(x)', Math.PI],
    ['(x-1)^0.5', 0.9],
    ['(x^2-0.49)^(1/5)', 0.7],
    ['(x-0.1-0.2)^(1/5)', 0.3],
    ['(x-0.3)^(1/5)', 0.1 + 0.2 - 1e-16],
    ['(x-0.7)^(1/5)', 0.6],
    ['(x-0.7)^(-1/5)', 0.7],
    ['1/(x-0.7)', 0.7],
    ['ln(abs(x-0.7))', 0.7],
    ['asin(x)', 1.1],
    ['sqrt(cosh(x)^2-sinh(x)^2)', 18],
    ['(cosh(x)^2-sinh(x)^2)^0.5', 18],
    ['arccos(cosh(x)^2-sinh(x)^2-0.5)', 18],
    ['floor(cosh(x)^2-sinh(x)^2+0.5)', 18],
    ['floor(100000000000000000*x)', 0.1],
    ['100000000000000000+x-100000000000000000', 3],
  ])('%s at %d has no value', (fn, x) => expect(at(fn, x)).toBeUndefined());

  it.each([
    ['sqrt(x^2-0.49)', 0.7, 0],
    ['sqrt(1.21-x^2)', 1.1, 0],
    ['(1.21-x^2)^0.5', 1.1, 0],
    ['(1.21-x^2)^(1/3)', 1.1, 0],
    ['sqrt(x-3)', 3, 0],
    ['(x-0.7)^(1/5)', 0.7, 0],
    ['(0.7-x)^0.1', 0.7, 0],
    ['(x+0.7)^(1/5)', -0.7, 0],
    ['(-x+0.7)^(1/5)', 0.7, 0],
    ['acos(x/0.1/3)', 0.3, 0],
    ['floor(x/0.1)', 0.3, 3],
    ['ceil(x*3)', 1.1, 4],
    ['ceil(x/0.1)', 0.3, 3],
    ['(-2)^(x/0.1)', 0.3, -8],
    ['1000000*sin(x)', Math.PI, 0],
    ['100000000*(sin(x)^2+cos(x)^2-1)', 1.3, 0],
    ['(sin(x+0.0000000001)-sin(x))/0.0000000001', Math.PI / 2, 0],
    ['x^x', 0, 1],
    ['2^-x', 1, 0.5],
    ['1/x', 0.0001, 10000],
    ['floor(x)', 0.7, 0],
  ])('%s at %d is exactly %d', (fn, x, y) => expect(at(fn, x)).toBe(y));

  it.each([
    ['exp(-x^2)', 5, Math.exp(-25)],
    ['x^9', 0.05, 0.05 ** 9],
    ['exp(-x)', 23.1, Math.exp(-23.1)],
    ['exp(-x)', 40, Math.exp(-40)],
    ['6.67e-11*x', 1, 6.67e-11],
    ['arctan(exp(x))', 40, Math.PI / 2],
    ['arctan(x^9)', -100, -Math.PI / 2],
    ['tanh(x^9)', 100, 1],
    ['tan(x)', 1.5708, Math.tan(1.5708)],
    ['sinh(x)-cosh(x)*tanh(x)/2', 1, Math.sinh(1) / 2],
  ])('%s at %d keeps its value %d', (fn, x, y) => expect((at(fn, x) ?? NaN) / y).toBeCloseTo(1, 7));

  it('refuses what compile refuses', () => expect(() => compileExact('2*z', ['x'])).toThrow(ExprError));
});
