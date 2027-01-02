import { describe, expect, it } from 'vitest';
import { applyMatrix, determinant, type Matrix, type Pair } from '../src/widgets/compute.js';
import { describeRows, describeSpace } from '../src/widgets/describe.js';
import { parseWidget } from '../src/widgets/registry.js';
import { fraction, operate, pivotsOf, readFraction, type Rows } from '../src/widgets/rows.js';
import { common, cut, inCube, meeting, pieces, type Sheet } from '../src/widgets/space.js';
import { moveMatrix } from '../src/widgets/story.js';

const rows = (...all: (number | string)[][]): Rows => all.map((row) => row.map(readFraction));
const close = (v: readonly number[]) => v.map((n) => expect.closeTo(n, 9));

describe('fractions', () => {
  it('are in lowest terms with the sign above', () => {
    expect(fraction(4, -6)).toEqual([-2, 3]);
    expect(fraction(0, -5)).toEqual([0, 1]);
    expect(readFraction('-10/4')).toEqual([-5, 2]);
    expect(Object.is(fraction(0, -5)[0], 0)).toBe(true);
  });
});

describe('row operations', () => {
  const start = rows([1, 2], [3, 4]);
  it('swap, scale and add', () => {
    expect(operate(start, { swap: [1, 2] })).toEqual(rows([3, 4], [1, 2]));
    expect(operate(start, { scale: [2, [1, 3]] })).toEqual(rows([1, 2], [1, '4/3']));
    expect(operate(start, { add: [2, [-3, 1], 1] })).toEqual(rows([1, 2], [0, -2]));
    expect(operate(start, {})).toBe(start);
  });

  it.each<[Rows, [number, number][]]>([
    [rows([2, 4, 6, -1], [-3, 1, 5, 0], [1, 3, 5, 1]), [[0, 0], [1, 1], [2, 3]]],
    [rows([0, 0], [0, 0]), []],
    [rows([0, 2], [0, 4]), [[0, 1]]],
    [rows([0, 1], [1, 0]), [[0, 0], [1, 1]]],
    [rows([1, 2], [2, 4], [0, 3]), [[0, 0], [1, 1]]],
  ])('pivot positions of %j', (matrix, pivots) => expect(pivotsOf(matrix)).toEqual(pivots));

  it('read as equations, without a 1 and without what is 0', () => {
    const text = (...all: (number | string)[][]) => describeRows(rows(...all), ['x', 'y', 'z'], 1, [], false, 'en');
    expect(text([1, -2, 0, 4], [0, -1, '1/3', '-5/2'], [0, 0, 0, 1])).toBe('x − 2y = 4\n−y + 1/3·z = −5/2\n0 = 1');
    expect(describeRows(rows([1, 2]), undefined, 0, [], true, 'sv')).toBe('Rad 1: 1; 2.');
  });
});

describe('planes', () => {
  const sheet = (a: number, b: number, c: number, d: number): Sheet => ({ n: [a, b, c], d });
  it.each<[string, Sheet[], unknown]>([
    ['the planes of section 1.1', [sheet(0, 0, 1, 0), sheet(1, -1, 0, 0), sheet(1, 1, 1, 2)], { kind: 'point', at: [1, 1, 0] }],
    ['the same with P₃ turned', [sheet(0, 0, 1, 0), sheet(1, -1, 0, 0), sheet(1, -1, 1, 2)], { kind: 'none' }],
    ['three around one line', [sheet(1, 0, 0, 0), sheet(0, 1, 0, 0), sheet(1, 1, 0, 0)], { kind: 'line' }],
    ['parallel', [sheet(1, 1, 1, 0), sheet(2, 2, 2, 1)], { kind: 'none' }],
    ['the same twice', [sheet(1, 1, 1, 1), sheet(2, 2, 2, 2)], { kind: 'plane' }],
  ])('%s', (_, planes, answer) => expect(common(planes)).toEqual(answer));

  it('fill the cube to its sides, and lie in their own plane', () => {
    for (const plane of [sheet(0, 0, 1, 0), sheet(1, -1, 0, 0), sheet(1, 1, 1, 2), sheet(3, -2, 1, 4)]) {
      const points = inCube(plane, 3);
      expect(points.length).toBeGreaterThan(2);
      for (const p of points) {
        expect(p.reduce((sum, x, i) => sum + x * (plane.n[i] ?? 0), 0)).toBeCloseTo(plane.d, 9);
        expect(Math.max(...p.map(Math.abs))).toBeCloseTo(3, 9);
      }
    }
    expect(inCube(sheet(1, 0, 0, 4), 3)).toEqual([]);
  });

  it('are cut where others pass, and a cut beside them changes nothing', () => {
    expect(pieces([sheet(1, 0, 0, 0), sheet(0, 1, 0, 0), sheet(0, 0, 1, 0)], 3)).toHaveLength(12);
    const square = inCube(sheet(0, 0, 1, 0), 3);
    expect(cut(square, sheet(1, 0, 0, 5))).toEqual(square);
    expect(cut(square, sheet(-1, 0, 0, -5))).toEqual([]);
  });

  it('meet in a line that both hold', () => {
    const ends = meeting(sheet(0, 0, 1, 0), sheet(1, -1, 0, 0), 3) ?? [[], []];
    expect(ends.map((p) => p[0]).sort()).toEqual(close([-3, 3]).sort());
    for (const [x = 0, y = 1, z = 1] of ends) expect([x - y, z]).toEqual(close([0, 0]));
    expect(meeting(sheet(1, 1, 1, 0), sheet(2, 2, 2, 1), 3)).toBeUndefined();
    expect(meeting(sheet(1, 0, 0, 2.9), sheet(1, 0.01, 0, 9), 3)).toBeUndefined();
  });
});

describe('vectors in space', () => {
  const all = [{ name: 'v₁', at: [1, 2, -1] }, { name: 'v₂', at: [2, 4, -2] }, { name: 'v₃', at: [0, 0, 1] }];
  const text = (count: number, weights?: number[]) => describeSpace({ vectors: all.slice(0, count), all, weights, sum: 's', hideSpan: false, planes: [] }, 'sv');
  it('say what they span and how the sum comes about', () => {
    expect(text(1)).toContain('är en linje');
    expect(text(2)).toContain('är en linje');
    expect(text(3)).toContain('är ett plan');
    expect(text(3, [1, 0, -2])).toContain('s = v₁ − 2v₃ = (1; 2; −3)');
  });
});

describe('from one matrix to another', () => {
  const [I, TURN, HALF]: Matrix[] = [[[1, 0], [0, 1]], [[0, -1], [1, 0]], [[-1, 0], [0, -1]]] as [Matrix, Matrix, Matrix];
  it('turns without shrinking, anticlockwise for half a turn', () => {
    for (const [from, to] of [[I, TURN], [TURN, HALF], [I, HALF], [[[0, 1], [1, 0]], [[-1, 0], [0, 1]]]] as [Matrix, Matrix][]) {
      for (const part of [0, 0.25, 0.5, 0.9]) expect(determinant(moveMatrix(from, to, part))).toBeCloseTo(determinant(from), 9);
      expect(moveMatrix(from, to, 0).flat()).toEqual(close(from.flat()));
      expect(moveMatrix(from, to, 1)).toEqual(to);
    }
    expect(applyMatrix(moveMatrix(I, HALF, 0.5), [1, 0])).toEqual(close([0, 1]) as unknown as Pair);
  });

  it('goes straight when it is no turn', () => {
    expect(moveMatrix(I, [[2, 0], [0, 4]], 0.5)).toEqual([[1.5, 0], [0, 2.5]]);
    expect(moveMatrix([[1, 1], [1, 1]], TURN, 0.5)).toEqual([[0.5, 0], [1, 0.5]]);
    expect(moveMatrix(I, [[2, 0], [0, 2]], 0.5)).toEqual([[1.5, 0], [0, 1.5]]);
  });
});

describe('the fields of the new figures', () => {
  const say = { en: 'a', sv: 'a' };
  const bad = (widget: unknown) => expect([widget, parseWidget(widget).ok]).toEqual([widget, false]);
  const ROWS = { type: 'rows', matrix: [[1, 2, 3, 4], [5, 6, 7, 8]], story: [{ say }, { say, add: [2, '-1/3', 1] }] };
  const SPACE = { type: 'space', vectors: [{ name: 'v', at: [1, 0, 0] }], sum: 's', weights: [1] };
  it('are checked', () => {
    for (const good of [ROWS, SPACE, { type: 'rows', matrix: [[1, 2, 1], [2, 3, 3]] }, { type: 'space', planes: [{ name: 'P₁', equation: [0, 0, 1, 0] }] }, { type: 'pose' }]) expect(parseWidget(good)).toMatchObject({ ok: true });
    for (const step of [{ add: [2, 1, 2] }, { add: [3, 1, 1] }, { swap: [1, 1] }, { scale: [1, 0] }, { scale: [1, '0/3'] }, { swap: [1, 2], scale: [1, 2] }]) bad({ ...ROWS, story: [{ say }, { say, ...step }] });
    bad({ ...ROWS, story: [{ say, swap: [1, 2] }, { say }] });
    bad({ ...ROWS, story: undefined });
    bad({ ...ROWS, names: ['x'] });
    bad({ ...ROWS, matrix: [[1, 2, 3], [4, 5]] });
    bad({ ...SPACE, sum: undefined });
    bad({ ...SPACE, weights: [1, 2] });
    bad({ ...SPACE, planes: [{ name: 'P', equation: [0, 0, 1, 0] }] });
    bad({ ...SPACE, story: [{ say }, { say, show: ['w'] }] });
    bad({ type: 'space', planes: [{ name: 'P', equation: [0, 0, 0, 1] }] });
  });
});

describe('what the registry refuses', () => {
  const say = { en: 'a', sv: 'a' };
  const planes = [{ name: 'P', equation: [1, 0, 0, 1] }, { name: 'Q', equation: [0, 0, 1, 0] }];
  const vectors = [{ name: 'u', at: [1, 0, 0] }, { name: 'v', at: [0, 1, 0] }];
  const long = [['997/991', '983/977', '971/967'], ['953/947', '941/937', '929/919'], ['911/907', '887/883', '881/877']];
  it.each<[string, object, string]>([
    ['a plane that turns over', { type: 'space', planes, story: [{ say }, { say, equations: [[-1, 0, 0, 1], [0, 0, 1, 0]] }] }, 'opposite numbers'],
    ['a hidden vector that counts in the sum', { type: 'space', vectors, sum: 's', weights: [1, 1], story: [{ say }, { say, show: ['u'] }] }, 'weight 0'],
    ['fractions that become too long', { type: 'rows', matrix: long, story: [{ say }, { say, scale: [1, '991/997'] }, { say, add: [2, '-953/947', 1] }, { say, add: [3, '-911/907', 1] }] }, 'too long'],
    ['rows that are no equations without an intro', { type: 'rows', matrix: [[1, 2], [3, 4]], right: 0, story: [{ say }, { say, swap: [1, 2] }] }, 'own intro'],
  ])('%s', (_, widget, reason) => {
    const parsed = parseWidget(widget);
    expect(parsed.ok ? [] : parsed.errors.join()).toContain(reason);
  });
});

it('draws planes that are the same one only once each', () => {
  const one: Sheet = { n: [1, 0, 0], d: 1 };
  expect(pieces([one, { n: [2, 0, 0], d: 2 }, one], 3)).toHaveLength(3);
});

it('says that a shared point lies outside the picture', () => {
  const planes = [[1, 0, 0, 1], [0, 1, 0, 1], [1, 1, 1, 10]].map((equation, i) => ({ name: `P${i}`, equation }));
  const text = (range: number) => describeSpace({ vectors: [], all: [], weights: undefined, sum: '', hideSpan: false, complement: undefined, planes, range }, 'sv');
  expect(text(3)).toContain('(1; 1; 8). Den ligger utanför bilden.');
  expect(text(8)).not.toContain('utanför');
  const edge = [[-3, 0, 1, 0], [-3, -1, 2, -3], [-1, 2, 0, 1]].map((equation, i) => ({ name: `P${i}`, equation }));
  expect(describeSpace({ vectors: [], all: [], weights: undefined, sum: '', hideSpan: false, complement: undefined, planes: edge, range: 3 }, 'en')).not.toContain('outside');
});
