import { describe, expect, it } from 'vitest';
import type { Matrix } from '../src/widgets/compute.js';
import { describeNetwork, describeOrbit, describeShift } from '../src/widgets/describe.js';
import { at, chain, curve, googleMatrix, hasCurves, kindOf } from '../src/widgets/orbit.js';
import { parseWidget } from '../src/widgets/registry.js';

const close = (v: readonly number[]) => v.map((n) => expect.closeTo(n, 9));
const SPECIES: Matrix = [[0.9, 0.8], [0.2, 0.9]];

describe('the type of a system', () => {
  it.each<[Matrix, string]>([
    [[[1.4, -0.1], [-0.1, 1.4]], 'repellor'],
    [SPECIES, 'saddle'],
    [[[0.5, -0.2], [-0.2, 0.5]], 'attractor'],
    [[[1, -0.9], [0.9, 1]], 'spiralRepellor'],
    [[[0, -1], [1, 0]], 'center'],
    [[[0.6, -0.2], [0.2, 0.6]], 'spiralAttractor'],
    [[[0.8, 0.4], [0.2, 0.6]], 'other'],
    [[[-2, 0], [0, 0.5]], 'saddle'],
    [[[0, 0], [0, 0]], 'attractor'],
  ])('of %j is %s', (matrix, kind) => expect(kindOf(matrix)).toBe(kind));
});

describe('the path', () => {
  it('has the numbers of the book at whole steps: 1.3^k · 2v₁ + 0.5^k · v₂', () => {
    for (const k of [0, 1, 2, 7]) {
      const [a, b] = [2 * 1.3 ** k, 0.5 ** k];
      expect(at(SPECIES, 1, [2, 3], k)).toEqual(close([2 * a - 2 * b, a + b]));
    }
  });

  it.each<[string, Matrix]>([['real', SPECIES], ['complex', [[0.6, -0.2], [0.2, 0.6]]], ['one double', [[2, 1], [0, 2]]], ['the same', [[3, 0], [0, 3]]]])('runs on one curve through the steps: eigenvalues %s', (_name, matrix) => {
    expect(hasCurves(matrix)).toBe(true);
    // Twice half a step is a step, and the curve meets the next step without a jump.
    const half = at(matrix, 1, [2, 1], 0.5);
    expect(at(matrix, 1, half, 0.5)).toEqual(close(at(matrix, 1, [2, 1], 1)));
    at(matrix, 1, [2, 1], 0.999999).forEach((n, i) => expect(n).toBeCloseTo(at(matrix, 1, [2, 1], 1)[i] ?? NaN, 4));
  });

  it('goes straight from step to step when an eigenvalue is not positive', () => {
    const flip: Matrix = [[-1, 0], [0, 0.5]];
    expect(hasCurves(flip)).toBe(false);
    expect(at(flip, 1, [2, 4], 0.5)).toEqual([0, 3]);
    expect(curve(flip, 1, [2, 4], 5)).toEqual([[2, 4]]);
  });

  it('multiplies the third coordinate by its own number', () => {
    expect(at([[0.6, 0], [0, 0.8]], 1.1, [4, 3, 1], 2)).toEqual(close([1.44, 1.92, 1.21]));
  });
});

describe('the chain', () => {
  it('shares the rank as the book does, and rests at 4/9, 1/3 and 2/9', () => {
    const google = googleMatrix([[2, 3], [1], [1, 2]]);
    expect(google).toEqual([[0, 1, 0.5], [0.5, 0, 0.5], [0.5, 0, 0]]);
    const ranks = chain(google, [1, 0, 0], 100);
    expect(ranks[1]).toEqual([0, 0.5, 0.5]);
    expect(ranks[100]).toEqual(close([4 / 9, 1 / 3, 2 / 9]));
  });

  it('has the voters of the book', () => {
    const voters = chain([[0.6, 0, 0.2], [0.4, 0.6, 0.2], [0, 0.4, 0.6]], [0.4, 0.3, 0.3], 10);
    expect([1, 2, 3, 5, 10].map((k) => voters[k]?.map((n) => n.toFixed(3)))).toEqual([
      ['0.300', '0.400', '0.300'], ['0.240', '0.420', '0.340'], ['0.212', '0.416', '0.372'], ['0.199', '0.404', '0.397'], ['0.200', '0.400', '0.400'],
    ]);
  });
});

describe('the words', () => {
  it('call λ an eigenvalue only where the determinant is 0', () => {
    expect(describeShift([[1, 2], [2, 1]], 3, 'en')).toContain('det(A − λI) = 0.\nSo λ is an eigenvalue');
    expect(describeShift([[1, 2], [2, 1]], 2.9, 'en')).not.toContain('eigenvalue');
    expect(describeShift([[0, -1], [1, 0]], 0, 'sv')).toContain('det(A − λI) = 1.');
  });

  it('tell where the system goes', () => {
    expect(describeOrbit(SPECIES, undefined, [4.2, 3.1], 1, 20, 'en')).toBe('x₁ = (4.2, 3.1)\nThe paths come close to one line and leave along another. The origin is a saddle.');
    expect(describeOrbit([[0.6, 0], [0, 0.8]], 1.1, [1, 2, 3], 2, 5, 'en')).toContain('third axis');
    expect(describeNetwork(['P', 'Q'], [800, 200], [720, 280], 1, 'en')).toBe('k = 1\nP: 800 · Q: 200');
    expect(describeNetwork(['P', 'Q'], [667, 333], [666.8, 333.2], 9, 'en')).toContain('almost nothing');
  });
});

describe('the registry', () => {
  const NETWORK = { type: 'network', names: ['1', '2'], links: [[2], [1]], start: [1, 0] };
  const ORBIT = { type: 'orbit', matrix: SPECIES, start: [2, 3] };
  it.each<[string, object, boolean]>([
    ['a network', NETWORK, true],
    ['a link to itself', { ...NETWORK, links: [[1], [1]] }, false],
    ['a link to nowhere', { ...NETWORK, links: [[3], [1]] }, false],
    ['a column that does not add to 1', { ...NETWORK, links: undefined, matrix: [[0.5, 1], [0.4, 0]] }, false],
    ['both a matrix and links', { ...NETWORK, matrix: [[0, 1], [1, 0]] }, false],
    ['nothing to pass on', { ...NETWORK, start: [0, 0] }, false],
    ['a path', ORBIT, true],
    ['a start in space without third', { ...ORBIT, start: [1, 2, 3] }, false],
    ['ready matrices without the first one', { ...ORBIT, matrices: [[[1, 0], [0, 1]]] }, false],
    ['a λ outside the slider', { type: 'shift', matrix: SPECIES, lambda: 7 }, false],
    ['a basis on one line', { type: 'transform', matrix: SPECIES, basis: [[1, 1], [2, 2]] }, false],
  ])('judges %s', (_name, raw, ok) => expect(parseWidget(raw).ok).toBe(ok));
});
