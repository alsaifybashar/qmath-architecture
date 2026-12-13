import { describe, expect, it } from 'vitest';
import { compile, ExprError } from '../src/expr.js';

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
