import { describe, expect, it } from 'vitest';
import type { Matrix, Pair } from '../src/widgets/compute.js';
import { describeNetwork, describeOrbit, describeShift } from '../src/widgets/describe.js';
import { alongWay, at, chain, curve, googleMatrix, hasCurves, kindOf, wayBetween } from '../src/widgets/orbit.js';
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
    [[[0, 0], [0, 0]], 'other'],
    [[[0.5, 0], [0, 0]], 'other'],
    [[[0.1, 0.1], [0.3, 0.3]], 'other'],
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

  it('has no curve when rounding turned an eigenvalue 0 into a tiny one', () => {
    expect(hasCurves([[0.1, 0.1], [0.3, 0.3]])).toBe(false);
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

describe('the links of a ring', () => {
  it('never run behind a place that is not theirs', () => {
    for (let count = 2; count <= 8; count++) {
      const places = Array.from({ length: count }, (_, i): Pair => [145 * Math.cos((2 * Math.PI * i) / count), 145 * Math.sin((2 * Math.PI * i) / count)]);
      for (let j = 0; j < count; j++)
        for (let i = 0; i < count; i++) {
          if (i === j) continue;
          const way = wayBetween(places, j, i);
          for (let s = 0; s <= 1; s += 0.02)
            places.forEach((place, k) => {
              const [x, y] = alongWay(way, s);
              // The largest circle of the book's eight pages has the radius 36.
              if (k !== i && k !== j) expect(Math.hypot(x - place[0], y - place[1]), `${count} places, ${j} to ${i}, past ${k}`).toBeGreaterThan(36);
            });
        }
    }
  });

  it('never end with their arrowhead on another link of the eight pages', () => {
    const links = [[2, 3], [4], [2, 5], [2, 6], [6, 7, 8], [8], [5, 8], [6, 7]];
    const places = links.map((_, i): Pair => [145 * Math.sin((Math.PI * i) / 4), -145 * Math.cos((Math.PI * i) / 4)]);
    const ways = links.flatMap((to, j) => to.map((i) => ({ end: places[i - 1] ?? [0, 0], points: Array.from({ length: 101 }, (_, s) => alongWay(wayBetween(places, j, i - 1), s / 100)) })));
    const away = ([a, b]: Pair, [x, y]: Pair) => Math.hypot(a - x, b - y);
    for (const way of ways) {
      const head = way.points.findLast((point) => away(point, way.end) > 35) ?? way.end;
      for (const other of ways) if (other !== way) expect(Math.min(...other.points.map((point) => away(point, head)))).toBeGreaterThan(8);
    }
  });
});

describe('the words', () => {
  it('call λ an eigenvalue only where the determinant is 0', () => {
    expect(describeShift([[1, 2], [2, 1]], 3, 'en')).toContain('det(A − λI) = 0.\nSo λ is an eigenvalue');
    expect(describeShift([[1, 2], [2, 1]], 2.9, 'en')).not.toContain('eigenvalue');
    expect(describeShift([[0, -1], [1, 0]], 0, 'sv')).toContain('det(A − λI) = 1.');
  });

  it('tell where the system goes', () => {
    expect(describeOrbit(SPECIES, undefined, [4.2, 3.1], 1, 20, 'en')).toBe('x₁ = (4.2, 3.1)\nMost paths come in along one line and go out along another. The origin is a saddle.');
    expect(describeOrbit([[0.6, 0], [0, 0.8]], 1.1, [1, 2, 6], 2, 5, 'en')).toBe('x₂ = (1, 2, 6)\nThe first two coordinates go to 0, so every path comes closer to the third axis.');
    expect(describeNetwork(['1', '2'], [0.00001, 1], [0, 1], 3, 'en')).toContain('1:\u00a0≈\u00a00 ·');
    expect(describeNetwork(['1', '2'], [0.0005, 0.0003], [0, 1], 3, 'en')).toContain('0.0005');
    expect(describeNetwork(['P', 'Q'], [800, 200], [720, 280], 1, 'en')).toBe('k = 1\nP:\u00a0800 · Q:\u00a0200');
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
    ['a turned picture of the plane', { ...ORBIT, degrees: 30 }, false],
    ['a step that turns the plane', { ...ORBIT, story: [{ say: { en: 'a', sv: 'a' } }, { say: { en: 'b', sv: 'b' }, degrees: 30 }] }, false],
    ['a slider without length', { type: 'shift', matrix: SPECIES, min: 0, max: 0 }, false],
    ['a λ outside the slider', { type: 'shift', matrix: SPECIES, lambda: 7 }, false],
    ['a basis on one line', { type: 'transform', matrix: SPECIES, basis: [[1, 1], [2, 2]] }, false],
  ])('judges %s', (_name, raw, ok) => expect(parseWidget(raw).ok).toBe(ok));
});
