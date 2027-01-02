import { describe, expect, it } from 'vitest';
import type { Pair } from '../src/widgets/compute.js';
import { addedTerms, bestLine, groupsOf, objective, onLine, sumOfSquares, toCentroids, variance } from '../src/widgets/data.js';
import { describeDot } from '../src/widgets/describe.js';
import { angleMark } from '../src/widgets/linear.js';
import { parseWidget } from '../src/widgets/registry.js';

describe('clusters', () => {
  const points: Pair[] = [[-2, 1], [1, 1], [1, 2], [3, 2]];
  it('reach the centroids and the objective 5/3 of section 6.1', () => {
    const centers = toCentroids(points, [[1, 2], [3, 2]]);
    expect(centers).toEqual([[0, expect.closeTo(4 / 3, 12)], [3, 2]]);
    expect(groupsOf(points, centers)).toEqual([0, 0, 0, 1]);
    expect(objective(points, centers)).toBeCloseTo(5 / 3, 12);
  });
  it('take the first of two centers as near, and leave one without points in its place', () => {
    expect(groupsOf([[0, 0]], [[1, 0], [-1, 0]])).toEqual([0]);
    expect(toCentroids([[0, 0], [1, 1]], [[0, 0], [9, 9]])).toEqual([[0.5, 0.5], [9, 9]]);
  });
});

describe('the line of least squares', () => {
  it('is that of section 6.5', () => {
    const points: Pair[] = [[1, 1], [2, 1], [3, 3]];
    expect(bestLine(points)).toEqual([expect.closeTo(-1 / 3, 12), expect.closeTo(1, 12)]);
    expect(sumOfSquares(points, [-1 / 3, 1])).toBeCloseTo(2 / 3, 12);
  });
  it('does not exist when all points lie above each other', () => expect(bestLine([[1, 0], [1, 2]])).toBeUndefined());
});

it('variance adds up in two orthogonal directions, and is that of section 7.2', () => {
  const points: Pair[] = [[2, 1], [1, 2], [-3, -3]];
  expect(variance(onLine(points, 45))).toBeCloseTo(9, 12);
  expect(variance(onLine(points, 135))).toBeCloseTo(1 / 3, 12);
  expect(variance(onLine(points, 20)) + variance(onLine(points, 110))).toBeCloseTo(variance(points), 12);
});

it('a part of a term comes in between two whole numbers', () => {
  const terms = { values: [4, 2], left: [[1, 0], [0, 1]], right: [[1, 0], [0, 1]] };
  expect([0, 1, 1.5, 2].map((k) => addedTerms(terms, k))).toEqual([[[0, 0], [0, 0]], [[4, 0], [0, 0]], [[4, 0], [0, 1]], [[4, 0], [0, 2]]]);
});

describe('the angle', () => {
  const text = (v: Pair, w: Pair) => describeDot({ name: 'v', at: v }, { name: 'w', at: w }, 'sv');
  it('has the sign of the dot product beside it', () => {
    expect(text([3, 1], [-2, 3])).toContain('v · w = −3\nVinkeln mellan dem: ≈ 105°.');
    expect(text([3, 1], [-1, 3])).toContain('v · w = 0\nVektorerna är ortogonala.');
    expect(text([3, 1], [0, 0])).toContain('Vektorerna är ortogonala.');
    expect(text([1, 1], [2, 2])).toContain('Vinkeln mellan dem: 0°.');
    expect(text([1, 1], [-2, -2])).toContain('Vinkeln mellan dem: 180°.');
  });
  it('is marked with a corner only when it is right', () => {
    expect(angleMark([3, 0], [0, 2], 9)).toEqual([[1, 0], [1, 1], [0, 1]]);
    expect(angleMark([3, 0], [1, 2], 9).length).toBeGreaterThan(3);
    expect(angleMark([3, 0], [0, 0], 9)).toEqual([]);
  });
});

describe('the registry', () => {
  const say = { en: 'a', sv: 'a' };
  const points = [[1, 1], [-1, -1]];
  const unit = [[1, 0], [0, 1]];
  const vectors = [{ name: 'v', at: [1, 0, 0] }];
  it.each<[string, object]>([
    ['clusters', { type: 'data', points, centers: unit, story: [{ say }, { say, join: true }] }],
    ['a line', { type: 'data', points, line: [0, 1] }],
    ['a rank with a small second value', { type: 'rank', values: [1.6, 0.6], left: unit, right: unit }],
    ['a power step with rounded decimals', { type: 'eigen', matrix: [[3, 0], [1, 2]], vector: [1, 0], power: true, story: [{ say }, { say, apply: true }, { say, vector: [1, 0.3333] }] }],
    ['a rank', { type: 'rank', values: [2, 1], left: unit, right: unit }],
    ['an angle', { type: 'projection', vector: [1, 2], onto: [[1, 0]], angle: true, names: { p: 'p', a: 'v', b: 'w' } }],
    ['a vector that moves', { type: 'space', vectors, story: [{ say, span: ['v'] }, { say, at: [[0, 1, 0]], complement: true }] }],
  ])('takes %s', (_, widget) => expect(parseWidget(widget)).toMatchObject({ ok: true }));
  it.each<[string, object]>([
    ['points that are all at the origin', { type: 'data', points: [[0, 0], [0, 0]], degrees: 0 }],
    ['two vectors with one name', { type: 'projection', vector: [1, 2], onto: [[1, 0]], angle: true, names: { p: 'p', a: 'b' } }],
    ['a span that changes under its complement', { type: 'space', vectors: [...vectors, { name: 'w', at: [0, 1, 0] }], story: [{ say, span: ['v'], complement: true }, { say, span: ['v', 'w'] }] }],
    ['what is shown changes under its complement', { type: 'space', vectors: [...vectors, { name: 'w', at: [0, 1, 0] }], story: [{ say, show: ['v'], complement: true }, { say, show: ['v', 'w'] }] }],
    ['a power step to zero', { type: 'eigen', matrix: [[2, 1], [1, 2]], vector: [1, 0], power: true, story: [{ say }, { say, apply: true }, { say, vector: [0, 0] }] }],
    ['columns beside vectors', { type: 'transform', matrix: unit, columns: true, vectors: [[1, 1]] }],
    ['one name for two vectors', { type: 'transform', matrix: unit, vectors: points, names: ['u', 'u'] }],
    ['a power step that is not Av divided', { type: 'eigen', matrix: [[2, 1], [1, 2]], vector: [1, 0], power: true, story: [{ say }, { say, apply: true }, { say }] }],
    ['points without anything to show', { type: 'data', points }],
    ['two things at once', { type: 'data', points, line: [0, 1], degrees: 0 }],
    ['a step that names what the figure has not', { type: 'data', points, line: [0, 1], story: [{ say }, { say, degrees: 9 }] }],
    ['a variance of points that are not demeaned', { type: 'data', points: [[1, 1], [2, 2]], degrees: 0 }],
    ['another number of centers', { type: 'data', points, centers: unit, story: [{ say }, { say, centers: [...unit, [2, 2]] }] }],
    ['a point outside the picture', { type: 'data', points: [[9, 9], [1, 1]], line: [0, 1] }],
    ['vectors that are not orthonormal', { type: 'rank', values: [2, 1], left: [[1, 0], [1, 0]], right: unit }],
    ['singular values that grow', { type: 'rank', values: [1, 2], left: unit, right: unit }],
    ['more terms than there are', { type: 'rank', values: [2, 1], left: unit, right: unit, story: [{ say }, { say, k: 3 }] }],
    ['an angle in space', { type: 'projection', vector: [1, 2, 0], onto: [[1, 0, 0]], angle: true }],
    ['another name for b without an angle', { type: 'projection', vector: [1, 2], onto: [[1, 0]], names: { p: 'p', a: 'v', b: 'w' } }],
    ['too few places', { type: 'space', vectors, story: [{ say }, { say, at: [] }] }],
    ['the span of an unknown vector', { type: 'space', vectors, story: [{ say }, { say, span: ['w'] }] }],
  ])('refuses %s', (_, widget) => expect(parseWidget(widget)).toMatchObject({ ok: false }));
});
