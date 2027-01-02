import { describe, expect, it } from 'vitest';
import type { Matrix, Pair } from '../src/widgets/compute.js';
import { describeAreaChange, describeCombination, describeEigen, describeEigenLines, describeFourier, describeMatrix, describeProjection, describeSingular, equals } from '../src/widgets/describe.js';
import { placeNames } from '../src/widgets/names.js';
import { arc, cosineParts, cosineSum, eigen, eigenState, keyMove, lattice, openView, project, rank, seenFrom, singularValues, tidy, toLine, turned, turnStep } from '../src/widgets/linear.js';

const near = (got: readonly number[], want: readonly number[]) => {
  expect(got).toHaveLength(want.length);
  want.forEach((n, i) => expect(got[i]).toBeCloseTo(n, 9));
};
const sine = ([a, b]: Pair, [c, d]: Pair) => Math.abs(a * d - b * c) / (Math.hypot(a, b) * Math.hypot(c, d));
const said = (matrix: Matrix, v: Pair) => describeEigen(matrix, v, 5, 'en');
const NAMES = { p: 'p', a: 'a' };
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
    expect(said([[1, 2], [2, 1]], [1, 0])).toContain('do not lie on the same line.\nv = (1, 0), Av = (1, 2).\nAngle between them: ≈ 63°.');
    expect(said([[1, 2], [2, 1]], [1, 1.01])).toContain('do not lie');
    expect(said([[1, 2], [2, 1]], [0, 0])).toContain('never an eigenvector');
    expect(said([[1, 2], [2, 4]], [2, -1])).toContain('Av is the zero vector, so v is an eigenvector with the eigenvalue 0.');
    expect(said([[0, -1], [1, 0]], [2, 1])).toContain('Angle between them: 90°.');
    const lines = (matrix: Matrix) => describeEigenLines(eigen(matrix), 'sv');
    expect(lines([[1, 2], [2, 1]])).toContain('3 och −1');
    expect(lines([[0, -1], [1, 0]])).toContain('inga reella');
    expect(lines([[2, 1], [0, 2]])).toContain('ligger på en linje');
    expect(lines([[2, 0], [0, 2]])).toContain('Alla vektorer utom nollvektorn');
  });
});

describe('numbers that do not fit in three decimals', () => {
  const lines = (matrix: Matrix, locale: 'en' | 'sv' = 'en') => describeEigenLines(eigen(matrix), locale);

  it('are marked as rounded, and exact ones are not', () => {
    expect(said(GOLDEN, eigen(GOLDEN).lines[0] ?? [0, 0])).toContain('Av ≈ 1.618 · v, so v is an eigenvector with the eigenvalue ≈ 1.618.');
    expect(lines(GOLDEN)).toBe('The eigenvalues are ≈ 1.618 and ≈ -0.618. Each has its own line of eigenvectors.');
    expect(lines(GOLDEN, 'sv')).toContain('≈ 1,618 och ≈ −0,618');
    for (const text of [lines([[1 / 3, 1], [0, 1 / 3]]), lines([[1 / 3, 0], [0, 1 / 3]]), lines([[1 / 3, 0], [0, 2]]), said([[1 / 3, 1], [0, 1 / 3]], [1, 0]), said([[1 / 3, 0], [0, 1 / 3]], [1, 1]), describeAreaChange([[1 / 3, 0], [0, 1]], 'en'), describeMatrix([[1 / 3, 0], [0, 1]], [], 'en').split('Det')[1]])
      expect(text).toMatch(/≈ 0\.333(?!3)/);
    expect(lines([[0.000123, 0], [0, 0]])).toContain('are 0.000123 and 0.');
    expect(said([[0.000123, 0], [0, 0]], [1, 0])).toContain('eigenvalue 0.000123.');
    expect(lines([[0.00001, 0], [0, 2]])).toContain('are 2 and 1·10⁻⁵.');
    expect(lines([[0.12345, 0], [0, 0.12345]])).toContain('The only eigenvalue is ≈ 0.123. Every');
    expect(lines([[0.12345, 1], [0, 0.12345]])).toContain('The only eigenvalue is ≈ 0.123. All');
    expect(lines([[0.000123, 0], [0, 2]])).toContain('are 2 and 0.000123.');
    expect(describeAreaChange([[0.33, 0], [0, 0.0333]], 'en')).toBe('Every area is multiplied by ≈ 0.011.');
    expect(describeAreaChange([[0.33, 0], [0, 0.0333]], 'sv')).toBe('Alla areor multipliceras med ≈ 0,011.');
  });

  it('a vector or a coefficient with a rounded number is not said to be equal', () => {
    expect(said([[1, 2], [2, 1]], [1, 1 / 3])).toContain('v ≈ (1, 0.333), Av ≈ (1.667, 2.333).');
    expect(said([[3, 0], [0, 1]], [1 / 3, 1])).toContain('v ≈ (0.333, 1), Av = (1, 1).');
    expect(describeEigen([[1, 2], [2, 1]], [1, 1 / 3], 5, 'sv')).toContain('v ≈ (1; 0,333)');
    expect(describeSingular([[1, 2], [-2, -1]], [Math.SQRT1_2, Math.SQRT1_2], [3, 1], 3, 'en')).toContain('x ≈ (0.707, 0.707), Ax ≈ (2.121, -2.121).');
    expect(describeProjection([1, 1], [[1, 2]], NAMES, 5, 'en')).toContain('b = (1, 1), p = (0.6, 1.2), b − p = (0.4, -0.2).');
    expect(describeProjection([1, 0], [[1, 1.5]], NAMES, 5, 'en')).toContain('b = (1, 0), p ≈ (0.308, 0.462), b − p ≈ (0.692, -0.462).');
    expect(describeCombination([[1 / 3, 0], [0, 1]], [1, 1], ['a', 'b'], 5, 'en')).toContain('s = av + bw ≈ (0.333, 0) + (0, 1) ≈ (0.333, 1).');
    expect(describeFourier([1, 2, 6], 2, 'en')).toBe('Largest distance between the sum and a value: 1.');
    expect(describeFourier([0, 1, 3], 1, 'en')).toBe('Largest distance between the sum and a value: ≈ 1.667.');
    expect([[0.5, 2], [1000.5, 0], [0.000123], [1.012e6]].map((numbers) => equals(...numbers))).toEqual(['=', '=', '=', '=']);
    expect([[0.5, 2 / 3], [1000.5001], [0.00012345], [1234567]].map((numbers) => equals(...numbers))).toEqual(['≈', '≈', '≈', '≈']);
  });

  it('get more digits when two eigenvalues would read the same', () => {
    const close: Matrix = [[10, 1e-4], [0, 10.0001]];
    expect(lines(close)).toContain('are 10.0001 and 10.');
    expect(said(close, [1, 1])).toContain('eigenvalue 10.0001.');
    expect(said(close, [1, 0])).toContain('eigenvalue 10.');
  });

  it('an angle is in whole degrees, but never falsely 0°, 1° or 180°', () => {
    expect(said([[-1, 0], [0.001, -1]], [1, 0])).toMatch(/^v and Av lie almost on the same line, but not quite\.\n.*\nAngle between them: more than 179\.9°\.$/);
    expect(describeEigen([[1, 0], [0.001, 1]], [1, 0], 5, 'sv')).toMatch(/^v och Av ligger nästan på samma linje, men inte riktigt\.\n.*\nVinkeln mellan dem: mindre än 0,1°\.$/);
    const angle = (degrees: number) => said([[1, 0], [Math.tan((degrees * Math.PI) / 180), 1]], [1, 0]).split('\n')[2];
    expect([42.3, 1.4, 0.97, 0.32, 0.04].map(angle)).toEqual(['≈ 42', '≈ 1', '≈ 0.9', '≈ 0.3', 'less than 0.1'].map((text) => `Angle between them: ${text}°.`));
    expect(said([[-1, 0], [0.01, -1]], [1, 0])).toContain('≈ 179.4°');
    expect([89.95, 90.05].map(angle)).toEqual(Array(2).fill('Angle between them: ≈ 90°.'));
    expect([90, 45].map((degrees) => said([[0, -1], [1, degrees === 90 ? 0 : 1]], degrees === 90 ? [2, 1] : [0, 1]).split('\n')[2])).toEqual(['Angle between them: 90°.', 'Angle between them: 45°.']);
    expect(describeEigen([[1, 0], [0.01, 1]], [1, 0], 5, 'sv')).toContain('≈ 0,5°');
  });
});

describe('a vector that leaves the picture', () => {
  it('is said to', () => {
    expect(said([[3, 0], [0, 1]], [2, 1])).toContain('Av = (6, 1) (outside the picture).');
    expect(said([[1, 0], [0, 5]], [2, 1])).toContain('Av = (2, 5).');
    expect(describeCombination([[2, 1], [1, 2]], [3, 1], ['a', 'b'], 5, 'sv')).toContain('= (6; 3) (utanför bilden) + (1; 2) = (7; 5) (utanför bilden).');
    expect(describeCombination([[2, 1], [1, 2]], [0, 3], ['c', 'd'], 5, 'en')).toContain('= (0, 0) + (3, 6) (outside the picture) = (3, 6) (outside the picture).');
    expect(describeProjection([5, 4], [[5, 1]], NAMES, 5, 'en')).toContain('p ≈ (5.577, 1.115) (outside the picture), b − p');
    expect(describeMatrix([[3, 0], [0, 1]], [[2, 1]], 'en', undefined, 5)).toContain('v₁ = (2, 1) → (6, 1) (outside the picture).');
    expect(describeMatrix([[3, 0], [0, 1]], [[2, 1]], 'en')).not.toContain('outside');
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
    const near2 = eigen([[1.1, -2], [0, 1]]).lines;
    let at: Pair = [2, 0];
    for (let press = 0; press < 30; press++) {
      const next = turned(at, turnStep(at, near2), near2);
      expect(sine(at, next), `press ${press}`).toBeGreaterThan(0.01);
      at = next;
    }
    expect(turnStep([1, 0], [])).toBeCloseTo(Math.PI / 12);
    expect(turnStep([1, 0], [[1, 0]])).toBeCloseTo(Math.PI / 12);
    expect(turnStep([1, 0], [[Math.cos(0.1), Math.sin(0.1)]])).toBeCloseTo(0.1);
  });
});

describe('the angle between two vectors', () => {
  const at = (degrees: number): Pair => [3 * Math.cos((degrees * Math.PI) / 180), 3 * Math.sin((degrees * Math.PI) / 180)];

  it('runs from the one to the other the short way, in every quadrant', () => {
    for (let from = 0; from < 360; from += 30)
      for (const turn of [-170, -90, -20, 20, 90, 170]) {
        const points = arc(at(from), at(from + turn), 1);
        near(points[0] ?? [], at(from).map((n) => n / 3));
        near(points.at(-1) ?? [], at(from + turn).map((n) => n / 3));
        // The middle of the arc lies between them and not behind.
        const middle = arc(at(from), at(from + turn / 2), 1).at(-1) ?? [0, 0];
        expect(Math.min(...points.map(([x, y]) => Math.hypot(x - middle[0], y - middle[1])))).toBeLessThan(0.06);
        for (const point of points) expect(Math.hypot(...point)).toBeCloseTo(1);
      }
  });

  it('is half a turn for opposite vectors, and nothing on one line or without a direction', () => {
    const half = arc([2, 1], [-4, -2], 1);
    near(half.at(-1) ?? [], [-2 / Math.sqrt(5), -1 / Math.sqrt(5)]);
    expect(half.some(([x, y]) => x < 0 && y > 0)).toBe(true);
    expect([arc([2, 1], [4, 2], 1), arc([0, 0], [1, 2], 1), arc([1, 2], [0, 0], 1)]).toEqual([[], [], []]);
  });
});

describe('the names of the vectors', () => {
  /** The four sides of a name's chip. */
  const box = ({ at: [x, y], size: [width, height] }: { at: Pair; size: Pair }) => ({ left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 });

  it('stand nearer to their own tip than to another', () => {
    const [own] = placeNames([{ name: 'Av₁', at: [50, 0], isHandle: false }, { name: 's', at: [80, 0], isHandle: false }], [], 212);
    const [x, y] = own?.at ?? [NaN, NaN];
    expect(Math.hypot(x - 50, y)).toBeLessThan(Math.hypot(x - 80, y));
  });

  it('stand clear of handles and arrows, and are never cut off', () => {
    for (let i = 0; i < 72; i++) {
      const at = (r: number, degrees: number): Pair => [r * Math.cos((degrees * Math.PI) / 180), r * Math.sin((degrees * Math.PI) / 180)];
      const tips = [{ name: 'v', at: at(90, 5 * i), isHandle: true }, { name: 'Av₁', at: at(179, 5 * i + 20), isHandle: false }];
      const arrows = tips.map(({ at }): [Pair, Pair] => [[0, 0], at]);
      const names = placeNames(tips, arrows, 212);
      for (const name of names) {
        const { left, right, top, bottom } = box(name);
        expect(Math.max(-left, right, -top, bottom)).toBeLessThanOrEqual(212);
        for (const [, [x, y]] of arrows)
          for (let t = 0; t <= 1; t += 0.02) expect(x * t > left && x * t < right && y * t > top && y * t < bottom, `${name.names[0]} at ${5 * i}°`).toBe(false);
        const [x, y] = tips[0]?.at ?? [0, 0];
        expect(Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom))).toBeGreaterThan(20);
      }
    }
  });

  it('move aside for an arrow that runs on past the tip', () => {
    const [v] = placeNames([{ name: 'v', at: [72, -36], isHandle: true }], [[[0, 0], [108, -54]], [[0, 0], [72, -36]]], 212);
    const { left, right, top, bottom } = box(v ?? { at: [0, 0], size: [0, 0] });
    for (let t = 0; t <= 1; t += 0.01) expect(108 * t > left && 108 * t < right && -54 * t > top && -54 * t < bottom).toBe(false);
  });

  it('are joined when the tips meet', () =>
    expect(placeNames([{ name: 'v', at: [50, 0], isHandle: true }, { name: 'Av', at: [55, 0], isHandle: false }], [], 212).map(({ names }) => names)).toEqual([['v', 'Av']]));
});

describe('span', () => {
  it('counts the dimension', () => {
    expect([rank([2, 1], [1, 2]), rank([1, 2], [-2, -4]), rank([0.1, 0.3], [0.3, 0.9]), rank([0, 0], [1, 2]), rank([0, 0], [0, 0])]).toEqual([2, 1, 1, 1, 0]);
    expect(rank([1, 1], [1, 1.001])).toBe(2);
  });

  it('draws a grid, one line or nothing', () => {
    // Through 1·v along w: from (2, 1) in the direction (0, 3), so x stays 2 on that line.
    const upright = lattice([2, 1], [0, 3], 5).filter(([from, to]) => Math.abs(from[0] - to[0]) < 1e-9).map(([from]) => from[0]);
    near(upright.sort((a, b) => a - b), [-4, -2, 0, 2, 4]);
    const [line] = lattice([0, 0], [1, 2], 5);
    expect(line?.[1][1]).toBeCloseTo(2 * (line?.[1][0] ?? 0));
    expect(lattice([1, 2], [-2, -4], 5)).toHaveLength(1);
    expect(lattice([0, 0], [0, 0], 5)).toEqual([]);
  });

  it.each<[string, Pair, Pair]>([['small', [0.1, 0], [0, 0.1]], ['nearly on one line', [1, 1], [1, 1.1]], ['almost flat', [3, 3], [3, 3.001]], ['uneven', [0.1, 0], [0, 3]], ['large', [3, 1], [-2, 3]]])('the grid covers the whole picture with few lines: %s', (_, v, w) => {
    const lines = lattice(v, w, 4);
    expect(lines.length).toBeLessThanOrEqual(82);
    for (const along of [v, w]) {
      const own = lines.filter(([[a, b], [c, d]]) => sine([c - a, d - b], along) < 1e-7);
      // How far from the origin each line runs, and how far a corner lies in the same direction.
      const away = own.map(([[a, b]]) => (a * along[1] - b * along[0]) / Math.hypot(...along)).sort((a, b) => a - b);
      const corner = (4 * (Math.abs(along[0]) + Math.abs(along[1]))) / Math.hypot(...along);
      const gap = Math.abs(v[0] * w[1] - v[1] * w[0]) / Math.hypot(...along);
      const step = own.length > 1 ? ((away[1] ?? 0) - (away[0] ?? 0)) / gap : 1;
      expect(own.length).toBeLessThanOrEqual(41);
      // Whole steps through multiples of the other vector, up to the last one before the corner.
      expect(step).toBeCloseTo(Math.round(step), 4);
      expect(corner - (away.at(-1) ?? 0)).toBeLessThan(step * gap + 1e-6);
      expect(away.at(-1)).toBeLessThan(corner + 1e-6);
    }
  });

  it('says the sum and the span', () => {
    expect(describeCombination([[2, 1], [1, 2]], [1.5, -1], ['a', 'b'], 5, 'en')).toBe('s = av + bw = (3, 1.5) + (-1, -2) = (2, -0.5).\nv and w do not lie on the same line. They are linearly independent, and their span is the whole plane.');
    expect(describeCombination([[1, 2], [-2, -4]], [1, 1], ['a', 'b'], 5, 'en')).toContain('(-1, -2).\nv and w lie on the same line. They are linearly dependent');
    expect(describeCombination([[0, 0], [1, 2]], [1, 1], ['a', 'b'], 5, 'en')).toContain('v is the zero vector. v and w are linearly dependent, and their span is only the line along w.');
    expect(describeCombination([[1, 2], [0, 0]], [1, 1], ['a', 'b'], 5, 'sv')).toContain('w är nollvektorn');
    expect(describeCombination([[0, 0], [0, 0]], [1, 1], ['a', 'b'], 5, 'en')).toContain('only the origin');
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
    // Three times the first vector, but not to the last digit of the computer.
    const same = project([1, 2, 3], [[0.1, 0.2, 0.3], [0.3, 0.6, 0.9]]);
    expect(same.basis).toHaveLength(1);
    near(same.p, [1, 2, 3]);
  });

  it('says what it is, special cases included', () => {
    expect(describeProjection([1, 3], [[3, 1]], NAMES, 5, 'en')).toBe('b = (1, 3), p = (1.8, 0.6), b − p = (-0.8, 2.4).\np is the point on the line that is closest to b.\nDistance from b to the line: ≈ 2.53.');
    expect(describeProjection([0.3, 0.9], [[0.1, 0.3]], NAMES, 5, 'en')).toContain('b already lies on the line, so p = b.\nDistance from b to the line: 0.');
    expect(describeProjection([-1, 3], [[3, 1]], NAMES, 5, 'en')).toContain('p = (0, 0), b − p = (-1, 3).\nb is perpendicular to the line');
    expect(describeProjection([1, 3], [[0, 0]], NAMES, 5, 'en')).toBe('b = (1, 3), p = (0, 0), b − p = (1, 3).\nThe vector to project onto is zero. It spans only the origin, so p is the zero vector.');
    expect(describeProjection([1, 2, 3], [[0, 0, 0], [0, 0, 0]], NAMES, 5, 'en')).toContain('Both vectors to project onto are zero. They span only the origin');
    expect(describeProjection([1, 2, 3], [[1, 0, 0], [-2, 0, 0]], NAMES, 5, 'en')).toContain('p = (1, 0, 0), b − p = (0, 2, 3).\na₁ and a₂ are linearly dependent, so they span only a line and not a plane.\np is the point on the line');
    expect(describeProjection([1, 2, 3], [[1, 0, 0], [0, 1, 0]], NAMES, 5, 'sv')).toContain('Avstånd från b till planet: 3.');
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

describe('the singular values', () => {
  // Worked out by hand from AᵀA: [[5, 4], [4, 5]], [[2, 0], [0, 8]] and [[1, 1], [1, 1]].
  it.each<[Matrix, Pair, Pair, Pair]>([
    [[[1, 2], [-2, -1]], [3, 1], [1, 1], [1, -1]],
    [[[1, 2], [-1, 2]], [Math.sqrt(8), Math.sqrt(2)], [0, 1], [1, 0]],
    [[[1, 1], [0, 0]], [Math.SQRT2, 0], [1, 1], [1, -1]],
  ])('%j', (matrix, sizes, ...directions) => {
    const { values, lines } = singularValues(matrix);
    near(values, sizes);
    directions.forEach((direction, i) => expect(sine(lines[i] ?? [0, 0], direction)).toBeCloseTo(0, 9));
  });

  it('tells the longest and the shortest Ax, and nothing in between', () => {
    const say = (matrix: Matrix, x: Pair) => describeSingular(matrix, x, singularValues(matrix).values, 3, 'en');
    const half = Math.SQRT1_2;
    expect(say([[1, 2], [-2, -1]], [half, half])).toMatch(/^\|Ax\| = 3 · the largest length there is/);
    expect(say([[1, 2], [-2, -1]], [half, -half])).toMatch(/^\|Ax\| = 1 · the smallest length there is/);
    expect(say([[1, 2], [-2, -1]], [1, 0])).toBe('|Ax| ≈ 2.236\nx = (1, 0), Ax = (1, -2).');
    // AᵀA of this one has the eigenvalues 15.08 and a rounding error.
    const flat: Matrix = [[-3, 1.2], [-2, 0.8]];
    expect(singularValues(flat).values[1]).toBeCloseTo(0, 12);
    expect(say(flat, singularValues(flat).lines[1] ?? [0, 0])).toMatch(/^\|Ax\| = 0 · the smallest length there is/);
    expect(say([[0, -1], [1, 0]], [1, 0])).toContain('|Ax| = 1 · the same length for every x');
    expect(say([[0, 0], [0, 0]], [1, 0])).toContain('|Ax| = 0 · the same length for every x');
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
