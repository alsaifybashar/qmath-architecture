import { describe, expect, it } from 'vitest';
import { ProblemError } from '@qmath/server';
import { newSeed, seededRandom, shuffle } from './prng.js';
import { drawExam, parseSelection } from './select.js';
import type { Candidate } from './select.js';

const id = (n: number) => `01JF8Z3K5M7Q9R2T4V6X8Y0A${n.toString().padStart(2, '0')}`;
const pool: Candidate[] = Array.from({ length: 20 }, (_, i) => ({
  questionId: id(i),
  version: 1,
  type: i % 2 ? 'mc' : 'numeric',
  topicIds: [i < 10 ? 'algebra' : 'geometry'],
}));

describe('seeded PRNG', () => {
  it('repeats for the same seed and differs for another', () => {
    const a = seededRandom('123456789012345');
    const b = seededRandom(123456789012345n);
    const xs = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(xs);
    expect(Array.from({ length: 5 }, seededRandom('-42'))).not.toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('new seeds fit a Postgres bigint', () => {
    const s = BigInt(newSeed());
    expect(s >= -(2n ** 63n) && s < 2n ** 63n).toBe(true);
  });

  it('shuffle is a permutation and leaves its input alone', () => {
    const input = [1, 2, 3, 4, 5];
    expect(shuffle(input, seededRandom('7')).sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('drawExam', () => {
  it('is reproducible from the seed whatever order the rows came in', () => {
    const a = drawExam(pool, {}, 8, '99');
    expect(drawExam([...pool].reverse(), {}, 8, '99')).toEqual(a);
    expect(a.map((x) => x.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(new Set(a.map((x) => x.questionId)).size).toBe(8);
    expect(drawExam(pool, {}, 8, '100')).not.toEqual(a);
  });

  it('draws only from the selected topics and types', () => {
    const drawn = drawExam(pool, { topicIds: ['geometry'], types: ['mc'] }, 5, '1');
    for (const d of drawn) {
      const c = pool.find((p) => p.questionId === d.questionId);
      expect(c?.type).toBe('mc');
      expect(c?.topicIds).toContain('geometry');
    }
  });

  it('leads with the questions of the lead topics, then the rest, in the seeded order', () => {
    const plain = drawExam(pool, {}, 20, '7');
    const lead = drawExam(pool, {}, 20, '7', ['geometry']);
    const topicOf = (qid: string) => pool.find((p) => p.questionId === qid)?.topicIds[0];
    expect(lead.slice(0, 10).every((d) => topicOf(d.questionId) === 'geometry')).toBe(true);
    expect(lead.slice(10).every((d) => topicOf(d.questionId) === 'algebra')).toBe(true);
    expect(lead.slice(0, 10).map((d) => d.questionId)).toEqual(plain.filter((d) => topicOf(d.questionId) === 'geometry').map((d) => d.questionId));
    expect(drawExam(pool, {}, 20, '7', ['unknown'])).toEqual(plain);
    expect(drawExam(pool, {}, 20, '7', ['geometry'])).toEqual(lead);
    expect(drawExam(pool, {}, 20, '7', [])).toEqual(plain);
    expect(drawExam(pool, {}, 20, '7', ['unknown'])).toEqual(plain);
    expect(drawExam([...pool].reverse(), {}, 5, '7', ['geometry'])).toEqual(drawExam(pool, {}, 5, '7', ['geometry']));
  });

  it('ranks by the weakest lead topic, so a long list of weak topics cannot push the weakest out', () => {
    const topicOf = (qid: string) => pool.find((p) => p.questionId === qid)?.topicIds[0];
    const drawn = drawExam(pool, {}, 12, '7', ['geometry', 'algebra']).map((d) => topicOf(d.questionId));
    expect(drawn).toEqual([...Array(10).fill('geometry'), 'algebra', 'algebra']);
    expect(drawExam(pool, {}, 3, '7', ['algebra', 'geometry']).map((d) => topicOf(d.questionId))).toEqual(['algebra', 'algebra', 'algebra']);
  });

  it('refuses with 409 when the pool is too small', () => {
    expect(() => drawExam(pool, { topicIds: ['geometry'], types: ['mc'] }, 6, '1')).toThrow(ProblemError);
  });
});

describe('parseSelection', () => {
  it('accepts empty, topics and types', () => {
    expect(parseSelection(null)).toEqual({});
    expect(parseSelection({ topicIds: ['t'], types: ['tf'] })).toEqual({ topicIds: ['t'], types: ['tf'] });
  });

  it.each([[[]], [{ topics: ['t'] }], [{ topicIds: 't' }], [{ types: ['essay'] }]])('rejects %j', (input) => {
    expect(() => parseSelection(input)).toThrow();
  });
});
