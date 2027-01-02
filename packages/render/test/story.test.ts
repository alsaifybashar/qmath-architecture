import { describe, expect, it } from 'vitest';
import { parseWidget } from '../src/widgets/registry.js';
import { hasCome, keysOf, mixMatrix, momentAt, turnTo } from '../src/widgets/story.js';
import type { Pair } from '../src/widgets/compute.js';

const say = { en: 'One thing.', sv: 'En sak.' };
const keys = keysOf({ vector: [1, 0] as Pair, apply: false }, [{}, { apply: true }, { vector: [1, 1] as Pair }], { apply: false });

describe('a story', () => {
  it('keeps what a step does not name, except a flag', () => {
    expect(keys).toEqual([
      { vector: [1, 0], apply: false },
      { vector: [1, 0], apply: true },
      { vector: [1, 1], apply: false },
    ]);
  });

  it('stands on each step exactly, and moves between two', () => {
    expect([0, 1, 2].map((at) => momentAt(keys, at))).toMatchObject([{ step: 0, part: 1 }, { step: 1, part: 1 }, { step: 2, part: 1, to: { vector: [1, 1] } }]);
    expect(momentAt(keys, 1.5)).toMatchObject({ step: 2, part: 0.5, from: { apply: true } });
    // Sums of tenths do not meet a whole number.
    expect(momentAt(keys, 0.1 + 0.2 + 0.7)).toMatchObject({ step: 1, part: 1 });
    expect([momentAt(keys, -1).step, momentAt(keys, 9).step]).toEqual([0, 2]);
  });

  it('never goes back within a step', () => {
    const parts = Array.from({ length: 20 }, (_, i) => momentAt(keys, 1 + (i + 1) / 20).part);
    expect([...parts].sort((a, b) => a - b)).toEqual(parts);
  });

  it('shows the image of v only when A has moved it there', () => {
    expect([0, 0.5, 1, 1.5, 2].map((at) => hasCome(keys, momentAt(keys, at), 'apply'))).toEqual([false, false, true, true, true]);
    const plain = keysOf({ apply: false }, [{}, {}], { apply: false });
    expect(hasCome(plain, momentAt(plain, 0), 'apply')).toBe(true);
  });
});

describe('the ways between two states', () => {
  it('end on the numbers that the author gave, not on rounded ones', () => {
    expect(turnTo([3, 0], [0.1, 0.7], 1)).toEqual([0.1, 0.7]);
    expect(mixMatrix([[0.3, 0], [0, 1]], [[0.1, 0.2], [0.7, 0.3]], 1)).toEqual([[0.1, 0.2], [0.7, 0.3]]);
  });

  it('turns the short way, and keeps the length of two vectors that are as long', () => {
    const [x, y] = turnTo([1, 1], [-1, 1], 0.5);
    expect([x, y]).toEqual([expect.closeTo(0), expect.closeTo(Math.SQRT2)]);
    const [a, b] = turnTo([-1, 1], [-1, -1], 0.5);
    expect([a, b]).toEqual([expect.closeTo(-Math.SQRT2), expect.closeTo(0)]);
    expect(turnTo([0, 0], [2, 4], 0.5)).toEqual([1, 2]);
  });

  it.each<[Pair, Pair, Pair]>([[[-1, 0], [1, 0], [0, -1]], [[0, 1], [0, -1], [-1, 0]], [[1, 1], [-2, -2], [-1.5 * Math.SQRT1_2 * Math.SQRT2, 1.5]]])('turns %j anticlockwise to the opposite %j', (v, w, half) => {
    expect(turnTo(v, w, 0.5)).toEqual(half.map((n) => expect.closeTo(n)));
  });
});

describe('the registry', () => {
  const eigen = (story: unknown) => parseWidget({ type: 'eigen', matrix: [[1, 2], [2, 1]], range: 4, story });
  it.each<[string, unknown, boolean]>([
    ['a story', [{ say }, { say, vector: [1, 1] }], true],
    ['one step', [{ say }], false],
    ['a step that says nothing', [{ say }, { vector: [1, 1] }], false],
    ['a step in one language', [{ say }, { say: { en: 'x' } }], false],
    ['a misspelt field', [{ say }, { say, vektor: [1, 1] }], false],
    ['a matrix that moves the plane', [{ say }, { say, apply: true }, { say }, { say, apply: true }], true],
    ['a start that moves', [{ say, apply: true }, { say }], false],
    ['two movements in a row', [{ say }, { say, apply: true }, { say, apply: true }], false],
    ['a vector outside the picture', [{ say }, { say, vector: [5, 1] }], false],
  ])('judges %s', (_name, story, ok) => expect(eigen(story).ok).toBe(ok));

  it('wants a vector of the right size, and a direction', () => {
    expect(parseWidget({ type: 'projection', vector: [3, 4], onto: [[2, 1]], story: [{ say }, { say, vector: [1, 2, 3] }] }).ok).toBe(false);
    expect(parseWidget({ type: 'projection', vector: [3, 4], onto: [[2, 1]], story: [{ say }, { say, drop: true }, { say }, { say, drop: true }] }).ok).toBe(false);
    expect(parseWidget({ type: 'singular', matrix: [[1, 2], [2, 1]], story: [{ say }, { say, direction: [0, 0] }] }).ok).toBe(false);
  });
});
