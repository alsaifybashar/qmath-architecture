import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { checkAnswer, gradeRequestOf, maxScoreOf, parseAnswerBody, settleVerdict, solutionOf } from './grading.js';
import type { Question } from './grading.js';

const q = (over: Partial<Question>): Question => ({ type: 'tf', answerKey: true, tolerance: null, units: null, symbolicForm: null, rubric: null, ...over });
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
    expect(checkAnswer(q({ type: 'aiGraded', symbolicForm: '2*x' }), 'So the answer is\n= 2x')).toBe('symbolic');
    expect(code(() => checkAnswer(q({ type: 'aiGraded' }), 42))).toBe('VALIDATION_FAILED');
  });

  it('scores AI questions by their rubric', () => {
    expect(maxScoreOf(q({ type: 'aiGraded', rubric: [{ maxPoints: 2 }, { maxPoints: 3 }] }))).toBe(5);
    expect(maxScoreOf(q({ type: 'numeric' }))).toBe(1);
  });
});

describe('gradeRequestOf (ADR-0047: the final answer first)', () => {
  it('compares a symbolic answer whole against the symbolic form, else the key', () => {
    expect(gradeRequestOf(q({ type: 'symbolic', answerKey: 'x^2', symbolicForm: 'x**2' }), 'x*x')).toEqual({ answer: 'x*x', answerKey: 'x**2', tolerance: null, units: null });
    expect(gradeRequestOf(q({ type: 'symbolic', answerKey: 'x^2' }), 'x*x')?.answerKey).toBe('x^2');
    expect(gradeRequestOf(q({ type: 'symbolic', answerKey: ['x'] }), 'x')).toBeUndefined();
  });

  it('checks a step-by-step answer by the text after the last = on its last line', () => {
    const ai = q({ type: 'aiGraded', answerKey: 'model answer', symbolicForm: '6*x', tolerance: null });
    expect(gradeRequestOf(ai, "f(x) = 3x^2\nf'(x) = 6x\n")?.answer).toBe('6x');
    expect(gradeRequestOf(ai, 'Answer: 6x')?.answer).toBe('Answer: 6x');
    expect(gradeRequestOf(q({ type: 'aiGraded', answerKey: 9.81, tolerance: 0.01, units: 'm/s^2' }), 'g = 9.8 m/s^2')).toEqual({
      answer: '9.8 m/s^2', answerKey: 9.81, tolerance: 0.01, units: 'm/s^2',
    });
  });

  it('cannot check a free-text key, an empty final line or one over 2 KB', () => {
    expect(gradeRequestOf(q({ type: 'aiGraded', answerKey: 'Since f is continuous…' }), 'x = 2')).toBeUndefined();
    expect(gradeRequestOf(q({ type: 'aiGraded', symbolicForm: 'x' }), 'so x =')).toBeUndefined();
    expect(gradeRequestOf(q({ type: 'aiGraded', symbolicForm: 'x' }), `= ${'1'.repeat(2049)}`)).toBeUndefined();
    expect(gradeRequestOf(q({ type: 'numeric', answerKey: 1 }), '1')).toBeUndefined();
  });

  it('leaves a last line with another relation or more than one value to AI, so it never earns full marks by accident', () => {
    const three = q({ type: 'aiGraded', answerKey: 3 });
    for (const line of ['x >= 3', 'x <= 3', 'x != 3', 'x ≥ 3', 'x \\geq 3', 'x = ±3', 'x = 2, y = 3', 'x = 5; y = 3', 'x = 5 or x = 3', 'x = 5 eller x = 3']) {
      expect(gradeRequestOf(three, `steps\n${line}`), line).toBeUndefined();
    }
    expect(gradeRequestOf(q({ type: 'aiGraded', answerKey: 2.5 }), 'x = 2,5')?.answer).toBe('2,5');
  });
});

describe('settleVerdict', () => {
  it('gives a correct final answer full marks with no AI, and sends a wrong or unreadable one to AI', () => {
    expect(settleVerdict('aiGraded', { verdict: 'CORRECT', reason: null }, 5)).toEqual({
      status: 'GRADED', grade: { correct: true, score: 5, maxScore: 5, feedback: { en: 'Correct.', sv: 'Rätt.' } },
    });
    expect(settleVerdict('aiGraded', { verdict: 'INCORRECT', reason: null }, 5)).toEqual({ status: 'AI', symbolicFinalCorrect: false });
    expect(settleVerdict('aiGraded', { verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }, 5)).toEqual({ status: 'AI' });
  });

  it('grades a symbolic answer, with 0 points when it cannot be read', () => {
    expect(settleVerdict('symbolic', { verdict: 'CORRECT', reason: null }, 1)).toMatchObject({ status: 'GRADED', grade: { correct: true, score: 1 } });
    expect(settleVerdict('symbolic', { verdict: 'INCORRECT', reason: 'WRONG_UNIT' }, 1)).toMatchObject({ grade: { correct: false, feedback: { en: 'Check the unit.' } } });
    expect(settleVerdict('symbolic', { verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }, 1)).toMatchObject({ status: 'UNDETERMINED', grade: { correct: false, score: 0 } });
  });
});

describe('solutionOf', () => {
  it('shows the authored solution in the locale, else the answer key as text', () => {
    const base = { solution: null, answerKey: 4, symbolicForm: null, units: null };
    expect(solutionOf({ ...base, solution: { en: 'Step 1', sv: 'Steg 1' } }, 'sv')).toBe('Steg 1');
    expect(solutionOf({ ...base, symbolicForm: 'x^2' }, 'en')).toBe('x^2');
    expect(solutionOf({ ...base, units: 'm' }, 'en')).toBe('4 m');
    expect(solutionOf({ ...base, answerKey: ['a', 'b'] }, 'en')).toBe('a, b');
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
