import { describe, expect, it } from 'vitest';
import type { Matrix, Pair } from '../src/widgets/compute.js';
import { describeAreaChange, describeCombination, describeEigen, describeEigenLines, describeFourier, describeProjection } from '../src/widgets/describe.js';
import { cosineParts, cosineSum, eigen, eigenState, keyMove, lattice, openView, project, rank, seenFrom, tidy, toLine, turned, turnStep } from '../src/widgets/linear.js';

const near = (got: readonly number[], want: readonly number[]) => {
  expect(got).toHaveLength(want.length);
  want.forEach((n, i) => expect(got[i]).toBeCloseTo(n, 9));
};
const sine = ([a, b]: Pair, [c, d]: Pair) => Math.abs(a * d - b * c) / (Math.hypot(a, b) * Math.hypot(c, d));
const said = (matrix: Matrix, v: Pair) => describeEigen(eigenState(matrix, v), v, 'en');
const GOLDEN: Matrix = [[1, 1], [1, 0]];

describe('eigen', () => {
  // By hand: the roots of x² - (a + d)x + (ad - bc), and (A - xI)v = 0.
  const CASES: [string, Matrix, number[], Pair[]][] = [
    ['two', [[1, 2], [2, 1]], [3, -1], [[1, 1], [1, -1]]],
    ['a triangle', [[2, 1], [0, -1]], [2, -1], [[1, 0], [1, -3]]],
    ['a diagonal', [[3, 0], [0, -1]], [3, -1], [[1, 0], [0, 1]]],
    ['a diagonal the other way', [[-1, 0], [0, 3]], [3, -1], [[0, 1], [1, 0]]],
    ['0 among them', [[1, 2], [2, 4]], [5, 0], [[1, 2], [2, -1]]],
    ['irrational', GOLDEN, [(1 + Math.sqrt(5)) / 2, (1 - Math.sqrt(5)) / 2], [[(1 + Math.sqrt(5)) / 2, 1], [(1 - Math.sqrt(5)) / 2, 1]]],
    ['one, with one line', [[2, 1], [0, 2]], [2], [[1, 0]]],
    ['one, where rounding hides it', [[1.1, 0.1], [-0.1, 0.9]], [1], [[1, -1]]],
    ['only 0', [[0, 1], [0, 0]], [0], [[1, 0]]],
    ['two that are very close', [[10, 1e-4], [0, 10.0001]], [10.0001, 10], [[1, 1], [1, 0]]],
  ];
  it.each(CASES)('finds the values and lines: %s', (_, matrix, values, lines) => {
    const found = eigen(matrix);
    near(found.values, values);
    expect(found.every).toBe(false);
    expect(found.lines).toHaveLength(lines.length);
    lines.forEach((line, i) => expect(sine(line, found.lines[i] ?? [0, 0])).toBeLessThan(1e-7));
    for (const line of found.lines) expect(eigenState(matrix, line).kind).toBe('on');
  });

  it('knows a matrix without real values, and one for which every vector counts', () => {
    expect(eigen([[0, -1], [1, 0]])).toEqual({ values: [], lines: [], every: false });
    expect(eigen([[1, 1], [-1, 1]]).values).toEqual([]);
    expect(eigen([[2, 0], [0, 2]])).toEqual({ values: [2], lines: [], every: true });
    expect(eigen([[0, 0], [0, 0]])).toEqual({ values: [0], lines: [], every: true });
  });

  it('says what is seen, special cases included', () => {
    expect(said([[1, 2], [2, 1]], [1, 1])).toBe('v and Av lie on the same line.\nv = (1, 1), Av = (3, 3).\nAv = 3 · v, so v is an eigenvector with the eigenvalue 3.');
    expect(said([[1, 2], [2, 1]], [1, -1])).toContain('eigenvalue -1.');
    expect(said([[1, 2], [2, 1]], [1, 0])).toContain('do not lie on the same line.\nv = (1, 0), Av = (1, 2).\nAngle between them: 63.435°.');
    expect(said([[1, 2], [2, 1]], [1, 1.01])).toContain('do not lie');
    expect(said([[1, 2], [2, 1]], [0, 0])).toContain('never an eigenvector');
    expect(said([[1, 2], [2, 4]], [2, -1])).toContain('Av is the zero vector, so v is an eigenvector with the eigenvalue 0.');
    expect(said([[0, -1], [1, 0]], [2, 1])).toContain('Angle between them: 90°.');
    expect(said(GOLDEN, eigen(GOLDEN).lines[0] ?? [0, 0])).toContain('Av ≈ 1.618 · v');
    const lines = (matrix: Matrix) => describeEigenLines(eigen(matrix), 'sv');
    expect(lines([[1, 2], [2, 1]])).toContain('3 och −1');
    expect(lines([[0, -1], [1, 0]])).toContain('inga reella');
    expect(lines([[2, 1], [0, 2]])).toContain('ligger på en linje');
    expect(lines([[2, 0], [0, 2]])).toContain('Alla vektorer utom nollvektorn');
  });
});

describe('moving a vector', () => {
  it('puts a dragged point on whole and half numbers or tenths, inside the picture', () => {
    expect(tidy([1.08, 1.95], 5)).toEqual([1, 2]);
    expect(tidy([1.42, -0.55], 5)).toEqual([1.5, -0.5]);
    expect(tidy([1.23, 0.77], 5)).toEqual([1.2, 0.8]);
    expect(tidy([7, -9], 5)).toEqual([5, -5]);
    expect(Object.is(tidy([-0.01, 0.01], 5)[0], 0)).toBe(true);
  });

  it('draws it to a line within reach only', () => {
    const { lines } = eigen([[1, 2], [2, 1]]);
    near(toLine([1.32, 1.3], lines, 0.1, 5), [1.3, 1.3]);
    expect(toLine([1.3, 1], lines, 0.1, 5)).toEqual([1.3, 1]);
    expect(eigenState(GOLDEN, toLine([1.6, 1], eigen(GOLDEN).lines, 0.1, 5)).kind).toBe('on');
  });

  it('moves by keys, stops at the edge and leaves other keys alone', () => {
    expect(keyMove([1.25, 1], 'ArrowRight', false, 5)).toEqual([1.4, 1]);
    expect(keyMove([1, 1], 'ArrowDown', true, 5)).toEqual([1, 0]);
    expect(keyMove([5, 1], 'ArrowRight', false, 5)).toEqual([5, 1]);
    expect(keyMove([1, 1], 'Tab', false, 5)).toBeUndefined();
  });

  it('never holds a key back on a line, for any slope', () => {
    for (let i = 0; i < 180; i += 3) {
      const line: Pair = [Math.cos((i * Math.PI) / 180), Math.sin((i * Math.PI) / 180)];
      for (const [key, axis, sign] of [['ArrowRight', 0, 1], ['ArrowLeft', 0, -1], ['ArrowUp', 1, 1], ['ArrowDown', 1, -1]] as const) {
        let at = toLine([2 * line[0], 2 * line[1]], [line], 0.03, 5);
        for (let press = 0; press < 5; press++) {
          const next = toLine(keyMove(at, key, false, 5) ?? at, [line], 0.03, 5);
          expect(sign * (next[axis] - at[axis]), `${i}° ${key}`).toBeGreaterThan(0.001);
          at = next;
        }
      }
    }
  });

  it('turns it, rests on a line, and steps to each line under reduced motion', () => {
    near(turned([2, 0], Math.PI / 2, []), [0, 2]);
    near(turned([2, 0], Math.PI / 2 + 0.05, [[0, 1]]), [0, 2]);
    near(turned([2, 0], -Math.PI / 2 + 0.05, [[0, 1]]), [0, -2]);
    expect(turnStep([1, 0], [])).toBeCloseTo(Math.PI / 12);
    expect(turnStep([1, 0], [[1, 0]])).toBeCloseTo(Math.PI / 12);
    expect(turnStep([1, 0], [[Math.cos(0.1), Math.sin(0.1)]])).toBeCloseTo(0.1);
  });
});

describe('span', () => {
  it('counts the dimension', () => {
    expect([rank([2, 1], [1, 2]), rank([1, 2], [-2, -4]), rank([0.1, 0.3], [0.3, 0.9]), rank([0, 0], [1, 2]), rank([0, 0], [0, 0])]).toEqual([2, 1, 1, 1, 0]);
    expect(rank([1, 1], [1, 1.001])).toBe(2);
  });

  it('draws a grid, one line or nothing', () => {
    expect(lattice([2, 1], [1, 2], 5)).toHaveLength(82);
    const [line] = lattice([0, 0], [1, 2], 5);
    expect(line?.[1][1]).toBeCloseTo(2 * (line?.[1][0] ?? 0));
    expect(lattice([1, 2], [-2, -4], 5)).toHaveLength(1);
    expect(lattice([0, 0], [0, 0], 5)).toEqual([]);
  });

  it('says the sum and the span', () => {
    expect(describeCombination([[2, 1], [1, 2]], [1.5, -1], 'en')).toBe('s = av + bw = (3, 1.5) + (-1, -2) = (2, -0.5).\nv and w do not lie on the same line. They are linearly independent, and their span is the whole plane.');
    expect(describeCombination([[1, 2], [-2, -4]], [1, 1], 'en')).toContain('(-1, -2).\nv and w lie on the same line. They are linearly dependent');
    expect(describeCombination([[0, 0], [1, 2]], [1, 1], 'en')).toContain('v is the zero vector. v and w are linearly dependent, and their span is only the line along w.');
    expect(describeCombination([[1, 2], [0, 0]], [1, 1], 'sv')).toContain('w är nollvektorn');
    expect(describeCombination([[0, 0], [0, 0]], [1, 1], 'en')).toContain('only the origin');
  });
});

describe('the determinant as area', () => {
  it.each<[Matrix, string]>([
    [[[2, 1], [0, 1]], 'Every area is multiplied by 2.'],
    [[[0, 1], [1, 0]], 'Every area stays the same. The determinant is negative: the plane is also mirrored.'],
    [[[1, 0], [0, -0.5]], 'Every area is multiplied by 0.5. The determinant is negative: the plane is also mirrored.'],
    [[[1, 2], [2, 4]], 'The whole plane lands on one line, so every area becomes 0.'],
    [[[0.1, 0.2], [0.3, 0.6]], 'The whole plane lands on one line, so every area becomes 0.'],
    [[[0, 0], [0, 0]], 'The whole plane lands on the origin, so every area becomes 0.'],
  ])('%j', (matrix, text) => expect(describeAreaChange(matrix, 'en')).toBe(text));
});

describe('projection', () => {
  it('onto a line and a plane', () => {
    // (1, 3)·(3, 1) = 6 and (3, 1)·(3, 1) = 10, so p = 0.6 (3, 1).
    const line = project([1, 3], [[3, 1]]);
    near(line.p, [1.8, 0.6]);
    near(line.rest, [-0.8, 2.4]);
    // The normal of the plane is (2, 0, 1) × (0, 3, 1) = (-3, -2, 6), and b·n/n·n = 12/49.
    const plane = project([2, 3, 4], [[2, 0, 1], [0, 3, 1]]);
    near(plane.rest, [-36 / 49, -24 / 49, 72 / 49]);
    near(plane.p, [134 / 49, 171 / 49, 124 / 49]);
    near(project([1, 2, 3], [[1, 0, 0], [1, 1, 0]]).p, [1, 2, 0]);
  });

  it('says what it is, special cases included', () => {
    expect(describeProjection([1, 3], [[3, 1]], 'en')).toBe('b = (1, 3), p = (1.8, 0.6), b − p = (-0.8, 2.4).\np is the point on the line that is closest to b.\nDistance from b to the line: 2.53.');
    expect(describeProjection([0.3, 0.9], [[0.1, 0.3]], 'en')).toContain('b already lies on the line, so p = b.\nDistance from b to the line: 0.');
    expect(describeProjection([-1, 3], [[3, 1]], 'en')).toContain('p = (0, 0), b − p = (-1, 3).\nb is perpendicular to the line');
    expect(describeProjection([1, 3], [[0, 0]], 'en')).toBe('b = (1, 3), p = (0, 0), b − p = (1, 3).\nThe vector to project onto is zero. It spans only the origin, so p is the zero vector.');
    expect(describeProjection([1, 2, 3], [[1, 0, 0], [-2, 0, 0]], 'en')).toContain('p = (1, 0, 0), b − p = (0, 2, 3).\na₁ and a₂ are linearly dependent, so they span only a line and not a plane.\np is the point on the line');
    expect(describeProjection([1, 2, 3], [[1, 0, 0], [0, 1, 0]], 'sv')).toContain('Avstånd från b till planet: 3.');
  });

  it('draws space right-handed, and starts where a plane is not seen from its edge', () => {
    near(seenFrom([0, 0, 1], 77), [0, Math.sqrt(3) / 2]);
    const [x, y, z] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => seenFrom(axis, 240));
    // Seen from in front of all three axes, x to y to z runs anticlockwise.
    const isLeft = ([a, b]: Pair = [0, 0], [c, d]: Pair = [0, 0]) => a * d - b * c > 0;
    expect([isLeft(x, y), isLeft(y, z), isLeft(z, x)]).toEqual([true, true, true]);
    for (const onto of [[[2, 0, 1], [0, 3, 1]], [[1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 0, 1]], [[1, 1, 0], [0, 0, 1]]]) {
      const { basis } = project([1, 1, 1], onto);
      const [[a, b], [c, d]] = [seenFrom(basis[0] ?? [], openView(basis)), seenFrom(basis[1] ?? [], openView(basis))];
      expect(Math.abs(a * d - b * c)).toBeGreaterThan(0.35);
    }
  });
});

describe('fourier', () => {
  it('finds the parts of values worked out by hand', () => {
    near(cosineParts([7, 7, 7]), [7, 0, 0]);
    // cos(π/6), cos(3π/6) and cos(5π/6) are √3/2, 0 and -√3/2.
    near(cosineParts([1, 2, 6]), [3, -5 / Math.sqrt(3), 1]);
    near(cosineParts([1, 0]), [0.5, 1 / Math.sqrt(2)]);
  });

  it('meets every value with every term, and starts from the average', () => {
    const values = [176, 181, 165, 139, 131, 137, 150, 160];
    const parts = cosineParts(values);
    near(values.map((_, k) => cosineSum(parts, 8, k)), values);
    expect(cosineSum(parts, 1, 3)).toBeCloseTo(154.875);
    expect(describeFourier(values, 8, 'en')).toBe('The sum meets every value.');
    expect(describeFourier([1, 2, 6], 1, 'en')).toBe('Largest distance between the sum and a value: 3.');
    expect(describeFourier([7, 7, 7], 1, 'sv')).toBe('Summan går genom alla värden.');
    expect(describeFourier([0, 0], 1, 'en')).toBe('The sum meets every value.');
  });
});
