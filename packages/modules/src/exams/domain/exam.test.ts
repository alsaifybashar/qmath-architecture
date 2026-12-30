import { describe, expect, it } from 'vitest';
import { gradeItem, gradingStatusOf, isPassed, summarizeAttempt, toExamQuestion } from './exam.js';
import type { SummaryItem } from './exam.js';

const tf = { type: 'tf' as const, answerKey: true, tolerance: null, units: null, symbolicForm: null, rubric: null };

describe('gradeItem', () => {
  it('scores an unanswered item 0 and an unparseable answer UNDETERMINED', () => {
    expect(gradeItem(tf, null)).toEqual({ status: 'GRADED', score: 0, feedback: null });
    expect(gradeItem(tf, 'yes')).toEqual({ status: 'UNDETERMINED', score: null, feedback: null });
    expect(gradeItem({ ...tf, type: 'aiGraded' }, 'Because.').status).toBe('GRADING_AI');
    expect(gradeItem({ ...tf, type: 'aiGraded', symbolicForm: '2*x' }, 'f(x) = x^2\nf\'(x) = 2x').status).toBe('PENDING_SYMBOLIC');
  });

  it('is PARTIAL while a symbolic item is pending, then waits on AI', () => {
    expect(gradingStatusOf(['GRADED', 'PENDING_SYMBOLIC', 'GRADING_AI'])).toBe('PARTIAL');
    expect(gradingStatusOf(['GRADED', 'GRADING_AI'])).toBe('GRADING_AI');
    expect(gradingStatusOf(['GRADED', 'UNDETERMINED'])).toBe('COMPLETE');
  });
});

describe('summarizeAttempt', () => {
  const item = (over: Partial<SummaryItem> = {}): SummaryItem => ({ status: 'GRADED', score: 1, maxScore: 2, topicIds: ['T1'], ...over });

  it('is final only when no item is pending, and adds up per topic', () => {
    const s = summarizeAttempt([item(), item({ score: 2, topicIds: ['T1', 'T2'] })], 0.5);
    expect(s).toEqual({
      gradingStatus: 'COMPLETE', final: true, score: 3, maxScore: 4, passed: true,
      perTopic: [{ topicId: 'T1', score: 3, max: 4 }, { topicId: 'T2', score: 2, max: 2 }],
    });
    for (const status of ['PENDING_SYMBOLIC', 'GRADING_AI', 'PENDING_AI'] as const) {
      expect(summarizeAttempt([item(), item({ status, score: null })], 0.5).final, status).toBe(false);
    }
    expect(summarizeAttempt([item({ status: 'PENDING_AI', score: null })], 0.5).gradingStatus).toBe('PENDING_AI');
  });

  it('counts AI grades in pass and topics, and an unreadable answer as 0 points (ADR-0047)', () => {
    const s = summarizeAttempt([item({ status: 'UNDETERMINED', score: null }), item({ score: 2, topicIds: ['T2'] })], 0.5);
    expect(s).toMatchObject({
      final: true, score: 2, maxScore: 4, passed: true,
      perTopic: [{ topicId: 'T1', score: 0, max: 2 }, { topicId: 'T2', score: 2, max: 2 }],
    });
  });

  it('leaves NOT_GRADED out of score, maxScore and topics; an attempt left with maxScore 0 is not passed', () => {
    const s = summarizeAttempt([item({ score: 1 }), item({ status: 'NOT_GRADED', score: null, maxScore: 5, topicIds: ['T2'] })], 0.5);
    expect(s).toMatchObject({ gradingStatus: 'COMPLETE', final: true, score: 1, maxScore: 2, passed: true, perTopic: [{ topicId: 'T1', score: 1, max: 2 }] });
    expect(summarizeAttempt([item({ status: 'NOT_GRADED', score: null })], 0.5)).toMatchObject({ final: true, score: 0, maxScore: 0, passed: false, perTopic: [] });
  });

  it('counts the settled items toward the score while AI items wait', () => {
    expect(summarizeAttempt([item({ score: 2 }), item({ status: 'GRADING_AI', score: null })], 0.5)).toMatchObject({
      gradingStatus: 'GRADING_AI', final: false, score: 2, maxScore: 4, perTopic: [{ topicId: 'T1', score: 2, max: 2 }],
    });
  });

  it("passes at the template's pass ratio of the maximum, never on an empty attempt", () => {
    expect(isPassed(8, 10, 0.8)).toBe(true);
    expect(isPassed(7.99, 10, 0.8)).toBe(false);
    expect(isPassed(1, 1, 1)).toBe(true);
    expect(isPassed(0, 0, 0.5)).toBe(false);
    expect(summarizeAttempt([item({ score: 1 })], 0.5).passed).toBe(true);
    expect(summarizeAttempt([item({ score: 1 })], 0.75).passed).toBe(false);
    expect(summarizeAttempt([], 0.5)).toMatchObject({ final: true, passed: false, perTopic: [] });
  });
});

describe('toExamQuestion', () => {
  const row = { question_id: 'q1', type: 'mc' as const, stem: { en: 'Pick', sv: 'Välj' }, max_score: '1' };
  it('carries an mc question\'s options in every locale, and none when the bank row has none', () => {
    expect(toExamQuestion({ ...row, options: ['$1$', '$2$'] }, 'sv')).toEqual({ questionId: 'q1', type: 'mc', stem: 'Välj', maxScore: 1, options: ['$1$', '$2$'] });
    expect(toExamQuestion({ ...row, options: null }, 'en')).not.toHaveProperty('options');
  });

  it('carries only the size of a matrix, never the key or the rule', () => {
    const matrix = { ...row, type: 'symbolic' as const, answer_rule: { kind: 'matrix' as const }, answer_key: '7;8|9;6' };
    expect(toExamQuestion(matrix, 'en')).toEqual({ questionId: 'q1', type: 'symbolic', stem: 'Pick', maxScore: 1, grid: { rows: 2, cols: 2 } });
    expect(toExamQuestion({ ...matrix, answer_rule: null }, 'en')).not.toHaveProperty('grid');
  });
});
