import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { checkAnswer, maxScoreOf, parseAnswerBody } from './grading.js';
import type { Question } from './grading.js';

const q = (over: Partial<Question>): Question => ({ type: 'tf', answerKey: true, tolerance: null, units: null, rubric: null, ...over });
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof ProblemError ? error.code : 'OTHER';
  }
  return 'NONE';
};

describe('checkAnswer', () => {
  it('grades multiple choice as an exact set of option IDs', () => {
    const mc = q({ type: 'mc', answerKey: ['a', 'c'] });
    expect(checkAnswer(mc, ['c', 'a'])).toMatchObject({ correct: true, score: 1, maxScore: 1 });
    expect(checkAnswer(mc, ['a'])).toMatchObject({ correct: false, score: 0 });
    expect(checkAnswer(mc, ['a', 'c', 'd'])).toMatchObject({ correct: false });
    expect(checkAnswer(q({ type: 'mc', answerKey: ['b'] }), 'b')).toMatchObject({ correct: true });
    expect(code(() => checkAnswer(mc, []))).toBe('VALIDATION_FAILED');
    expect(code(() => checkAnswer(mc, [1]))).toBe('VALIDATION_FAILED');
  });

  it('grades true/false', () => {
    expect(checkAnswer(q({}), true)).toMatchObject({ correct: true, feedback: { en: 'Correct.', sv: 'Rätt.' } });
    expect(checkAnswer(q({}), false)).toMatchObject({ correct: false });
    expect(code(() => checkAnswer(q({}), 'true'))).toBe('VALIDATION_FAILED');
  });

  it('grades numbers with tolerance and units', () => {
    const n = q({ type: 'numeric', answerKey: 9.81, tolerance: 0.01, units: 'm/s^2' });
    expect(checkAnswer(n, { value: 9.815, unit: ' m/s^2' })).toMatchObject({ correct: true });
    expect(checkAnswer(n, { value: 9.9, unit: 'm/s^2' })).toMatchObject({ correct: false });
    expect(checkAnswer(n, 9.81)).toMatchObject({ correct: false, feedback: { en: 'Check the unit.' } });
    expect(checkAnswer(q({ type: 'numeric', answerKey: 4 }), 4)).toMatchObject({ correct: true });
    expect(checkAnswer(q({ type: 'numeric', answerKey: 4 }), 4.001)).toMatchObject({ correct: false });
    for (const bad of ['4', [4], { value: Number.NaN }, { value: 4, unit: 3 }]) {
      expect(code(() => checkAnswer(n, bad))).toBe('VALIDATION_FAILED');
    }
  });

  it('sends symbolic and free-text answers on, within their size limits', () => {
    expect(checkAnswer(q({ type: 'symbolic', answerKey: 'x^2' }), 'x*x')).toBe('symbolic');
    expect(code(() => checkAnswer(q({ type: 'symbolic' }), 'x'.repeat(2049)))).toBe('VALIDATION_FAILED');
    expect(code(() => checkAnswer(q({ type: 'symbolic' }), ' '))).toBe('VALIDATION_FAILED');
    expect(checkAnswer(q({ type: 'aiGraded' }), 'Because…')).toBe('ai');
    expect(code(() => checkAnswer(q({ type: 'aiGraded' }), 42))).toBe('VALIDATION_FAILED');
  });

  it('scores AI questions by their rubric', () => {
    expect(maxScoreOf(q({ type: 'aiGraded', rubric: [{ maxPoints: 2 }, { maxPoints: 3 }] }))).toBe(5);
    expect(maxScoreOf(q({ type: 'numeric' }))).toBe(1);
  });
});

describe('parseAnswerBody', () => {
  it('accepts exactly {answer}', () => {
    expect(parseAnswerBody({ answer: false })).toBe(false);
    for (const bad of [null, [], 'x', {}, { answer: null }, { answer: 1, userId: 'x' }]) {
      expect(code(() => parseAnswerBody(bad))).toBe('VALIDATION_FAILED');
    }
  });
});
