import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { checkAnswer, gradeRequestOf, maxScoreOf, parseAnswerBody, parseAttemptBody, settleVerdict, solutionOf } from './grading.js';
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

/** Key, tolerance, answer, correct. 1e-400 is 0 in a double.
 * services/grader/tests/test_tolerance.py has the same table, but two rows differ: there a difference below 1e-50 is 0. */
const TOLERANCE_CASES: [string, string, string, boolean][] = [
  ['0.3', '0.1', '0.4', true],
  ['0.3', '0.1', '0.2', true],
  ['0.3', '0.1', '0.401', false],
  ['0.3', '0.1', '0.199', false],
  ['0.3', '0.1', '0.40000000000001', false],
  ['0.3', '0', '0.3', true],
  ['0.30000000000000004', '0', '0.3', true],
  ['0.3', '0', '0.30000000000001', false],
  ['0.3', '0.3', '0', true],
  ['0.1', '0.3', '-0.2', true],
  ['0.1', '0.3', '-0.20000000000001', false],
  ['-0.3', '0.1', '-0.4', true],
  ['-0.3', '0.1', '-0.2', true],
  ['-0.3', '0.1', '-0.401', false],
  ['-0.3', '0.1', '0.3', false],
  ['9.81', '0.05', '9.86', true],
  ['9.81', '0.05', '9.87', false],
  ['0', '0', '0', true],
  ['0', '0', '-0', true],
  ['0', '0', '1e-19', false],
  ['0', '0', '1e-49', false],
  ['0', '0', '1e-300', false],
  ['0', '0.1', '-0.1', true],
  ['0', '0.1', '0.10000000000001', false],
  ['0', '1e-19', '1e-19', true],
  ['0', '1e-19', '1.0001e-19', false],
  ['1.6e-19', '1e-21', '1.61e-19', true],
  ['1.6e-19', '1e-21', '1.59e-19', true],
  ['1.6e-19', '1e-21', '1.611e-19', false],
  ['1.6e-19', '1e-21', '0', false],
  ['1.6e-19', '0', '1.6e-19', true],
  ['1.6e-19', '0', '1.60000000000001e-19', false],
  ['-1.6e-19', '1e-21', '1.6e-19', false],
  ['1.6e-19', '1', '1', true],
  ['1.6e-19', '1', '1.00000000000001', false],
  ['1e12', '0', '1000000000000', true],
  ['1e12', '0', '1000000000001', false],
  ['1e12', '0.1', '1000000000000.1', true],
  ['1e12', '0.1', '999999999999.9', true],
  ['1e12', '0.1', '1000000000000.2', false],
  ['1e12', '1e-19', '1e12', true],
  ['1e12', '1e-19', '1000000000000.01', false],
  ['-1e12', '1', '-1000000000001', true],
  ['-1e12', '1', '-1000000000002', false],
  ['1e12', '1e15', '-999000000000000', true],
  ['1e12', '1e15', '-999000000000001', false],
  ['999999999999999', '0', '999999999999998', false],
  ['0.3333333333333333', '0', '0.33333333333333333333333333333333', true],
  ['0.3', '0.1', '0.39999999999999999999999999999999', true],
  ['3.14159265358979', '0', '3.14159265358978', false],
  ['1e-320', '0', '1e-320', true],
  ['1e-320', '0', '2e-320', false],
  ['0', '0', '1e-400', true],
  ['1.7e308', '1e307', '1.6e308', true],
  ['1.7e308', '1.7e308', '-1.7e308', false],
  ['-1.7e308', '0', '1.7e308', false],
];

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

  it.each(TOLERANCE_CASES)('key %s, tolerance %s: %s is correct: %s', (key, tolerance, answer, correct) => {
    const n = q({ type: 'numeric', answerKey: Number(key), tolerance: Number(tolerance) });
    expect(checkAnswer(n, Number(answer))).toMatchObject({ correct, score: correct ? 1 : 0 });
    expect(checkAnswer({ ...n, units: 'm' }, { value: Number(answer), unit: 'm' })).toMatchObject({ correct });
    expect(checkAnswer({ ...n, units: 'm' }, { value: Number(answer), unit: 's' })).toMatchObject({ correct: false });
  });

  it('agrees with exact decimal arithmetic for numbers of up to 14 digits', () => {
    let seed = 1;
    const below = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return Math.floor((seed / 2147483647) * n);
    };
    const digits = () => below(10 ** (1 + below(14)));
    for (let i = 0; i < 20_000; i += 1) {
      const key = digits() * (below(2) === 0 ? 1 : -1);
      const tolerance = below(5) === 0 ? 0 : digits();
      const answer = key + (below(2) === 0 ? 1 : -1) * (tolerance + (below(4) === 0 ? digits() : below(5) - 2));
      // Whole numbers of this size are exact in a double; the power of ten makes them decimals that are not.
      const power = below(40) - 30;
      const [k, t, a] = [key, tolerance, answer].map((n) => Number(`${n}e${power}`)) as [number, number, number];
      const { correct } = checkAnswer(q({ type: 'numeric', answerKey: k, tolerance: t }), a) as { correct: boolean };
      if (correct !== Math.abs(answer - key) <= tolerance) expect.fail(`key ${k}, tolerance ${t}, answer ${a}: ${correct}`);
    }
  });

  it('never accepts an answer for a key that is not a number', () => {
    for (const answerKey of [Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(checkAnswer(q({ type: 'numeric', answerKey, tolerance: 1 }), 1)).toMatchObject({ correct: false });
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

  it('gives the text of a typical error: the wrong option, or a number within the tolerance (ADR-0064)', () => {
    const typicalErrors = [{ answer: 'b', feedback: { en: 'B!', sv: 'B!' } }, { answer: 'd', feedback: { en: 'D!', sv: 'D!' } }];
    const mc = q({ type: 'mc', answerKey: ['a', 'c'], typicalErrors });
    expect(checkAnswer(mc, ['a', 'd'])).toEqual({ correct: false, score: 0, maxScore: 1, feedback: { en: 'D!', sv: 'D!' } });
    expect(checkAnswer(mc, ['a'])).toMatchObject({ correct: false, feedback: { en: 'Not correct.' } });
    expect(checkAnswer(mc, ['a', 'c'])).toMatchObject({ correct: true, feedback: { en: 'Correct.' } });

    const n = q({ type: 'numeric', answerKey: 1, tolerance: 0.5, units: 'm', typicalErrors: [{ answer: 2, feedback: { en: 'Two!', sv: 'Två!' } }] });
    expect(checkAnswer(n, { value: 2.5, unit: 'm' })).toMatchObject({ correct: false, feedback: { sv: 'Två!' } });
    expect(checkAnswer(n, { value: 2.6, unit: 'm' })).toMatchObject({ feedback: { en: 'Not correct.' } });
    expect(checkAnswer(n, { value: 2, unit: 'cm' })).toMatchObject({ feedback: { en: 'Not correct.' } });
    // Right within the tolerance of both: the key decides.
    expect(checkAnswer(n, { value: 1.5, unit: 'm' })).toMatchObject({ correct: true });
    expect(checkAnswer(n, { value: 1.5, unit: 's' })).toMatchObject({ feedback: { en: 'Check the unit.' } });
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

  it('sends the rule and the typical errors only when the question has them (ADR-0064)', () => {
    const rule = { kind: 'matrix' } as const;
    const typicalErrors = [{ answer: '2|1', feedback: { en: 'a', sv: 'a' } }];
    expect(gradeRequestOf(q({ type: 'symbolic', answerKey: '1|2', answerRule: rule, typicalErrors }), '1|3')).toEqual({
      answer: '1|3', answerKey: '1|2', tolerance: null, units: null, rule, typicalErrors: ['2|1'],
    });
    expect(gradeRequestOf(q({ type: 'symbolic', answerKey: 'x', answerRule: null, typicalErrors: null }), 'x')).toEqual({ answer: 'x', answerKey: 'x', tolerance: null, units: null });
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
    expect(settleVerdict({ type: 'aiGraded' }, { verdict: 'CORRECT', reason: null }, 5)).toEqual({
      status: 'GRADED', grade: { correct: true, score: 5, maxScore: 5, feedback: { en: 'Correct.', sv: 'Rätt.' } },
    });
    expect(settleVerdict({ type: 'aiGraded' }, { verdict: 'INCORRECT', reason: null }, 5)).toEqual({ status: 'AI', symbolicFinalCorrect: false });
    expect(settleVerdict({ type: 'aiGraded' }, { verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }, 5)).toEqual({ status: 'AI' });
  });

  it('grades a symbolic answer, with 0 points when it cannot be read', () => {
    expect(settleVerdict({ type: 'symbolic' }, { verdict: 'CORRECT', reason: null }, 1)).toMatchObject({ status: 'GRADED', grade: { correct: true, score: 1 } });
    expect(settleVerdict({ type: 'symbolic' }, { verdict: 'INCORRECT', reason: 'WRONG_UNIT' }, 1)).toMatchObject({ grade: { correct: false, feedback: { en: 'Check the unit.' } } });
    expect(settleVerdict({ type: 'symbolic' }, { verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }, 1)).toMatchObject({ status: 'UNDETERMINED', grade: { correct: false, score: 0 } });
  });
});

describe('settleVerdict with typical errors (ADR-0064)', () => {
  const typicalErrors = [{ answer: 'x', feedback: { en: 'One', sv: 'Ett' } }, { answer: 'y', feedback: { en: 'Two', sv: 'Två' } }];
  const feedback = (v: Parameters<typeof settleVerdict>[1]) => (settleVerdict({ type: 'symbolic', typicalErrors }, v, 1) as { grade: { feedback: { en: string } } }).grade.feedback.en;

  it("gives the author's text, else the reason, else that the answer is wrong", () => {
    expect(feedback({ verdict: 'INCORRECT', reason: null, matched: 1 })).toBe('Two');
    expect(feedback({ verdict: 'INCORRECT', reason: 'WRONG_SIZE', matched: 0 })).toBe('One');
    expect(feedback({ verdict: 'INCORRECT', reason: 'WRONG_SIZE' })).toBe('The number of rows or columns is not right.');
    expect(feedback({ verdict: 'INCORRECT', reason: 'MISSING_CONSTANT' })).toBe('Almost right: the constant is missing.');
    expect(feedback({ verdict: 'INCORRECT', reason: 'NEW_REASON', matched: 9 })).toBe('Not correct.');
    expect(feedback({ verdict: 'CORRECT', reason: null })).toBe('Correct.');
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

describe('parseAttemptBody (LRN-58)', () => {
  it('reads the seconds and the hints, and takes a missing one as 0', () => {
    expect(parseAttemptBody({ answer: 4, durationSec: 31, hintsUsed: 2 })).toEqual({ answer: 4, durationSec: 31, hintsUsed: 2 });
    expect(parseAttemptBody({ answer: 4, draw: '1.2' })).toEqual({ answer: 4, draw: '1.2', durationSec: 0, hintsUsed: 0 });
    expect(parseAttemptBody({ answer: 4 })).toEqual({ answer: 4, durationSec: 0, hintsUsed: 0 });
  });

  it('clamps a value out of range and refuses one that is no number', () => {
    expect(parseAttemptBody({ answer: 4, durationSec: 99999, hintsUsed: 9 })).toMatchObject({ durationSec: 3600, hintsUsed: 3 });
    expect(parseAttemptBody({ answer: 4, durationSec: -5, hintsUsed: -1 })).toMatchObject({ durationSec: 0, hintsUsed: 0 });
    expect(parseAttemptBody({ answer: 4, durationSec: 1.6 })).toMatchObject({ durationSec: 2 });
    for (const bad of [{ durationSec: '5' }, { hintsUsed: null }, { durationSec: Number.NaN }, { draw: 1 }, { draw: null }, { other: 1 }]) {
      expect(code(() => parseAttemptBody({ answer: 4, ...bad }))).toBe('VALIDATION_FAILED');
    }
  });
});
