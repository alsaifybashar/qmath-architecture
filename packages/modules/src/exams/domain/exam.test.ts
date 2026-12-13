import { describe, expect, it } from 'vitest';
import { gradeItem, gradingStatusOf, isPassed, PASS_RATIO, summarizeAttempt } from './exam.js';
import type { SummaryItem } from './exam.js';

const tf = { type: 'tf' as const, answerKey: true, tolerance: null, units: null, rubric: null };

describe('gradeItem', () => {
  it('scores an unanswered item 0 and an unparseable answer UNDETERMINED', () => {
    expect(gradeItem(tf, null)).toEqual({ status: 'GRADED', score: 0, feedback: null });
    expect(gradeItem(tf, 'yes')).toEqual({ status: 'UNDETERMINED', score: null, feedback: null });
    expect(gradeItem({ ...tf, type: 'aiGraded' }, 'Because.').status).toBe('GRADING_AI');
  });

  it('is PARTIAL while a symbolic item is pending, then waits on AI', () => {
    expect(gradingStatusOf(['GRADED', 'PENDING_SYMBOLIC', 'GRADING_AI'])).toBe('PARTIAL');
    expect(gradingStatusOf(['GRADED', 'GRADING_AI'])).toBe('GRADING_AI');
    expect(gradingStatusOf(['GRADED', 'UNDETERMINED'])).toBe('COMPLETE');
  });
});

describe('summarizeAttempt', () => {
  const item = (over: Partial<SummaryItem> = {}): SummaryItem => ({ status: 'GRADED', score: 1, maxScore: 2, provisional: null, topicIds: ['T1'], ...over });

  it('is final only when every item is GRADED, and adds up per topic', () => {
    const s = summarizeAttempt([item(), item({ score: 2, topicIds: ['T1', 'T2'] })]);
    expect(s).toEqual({
      gradingStatus: 'COMPLETE', final: true, score: 3, maxScore: 4, passed: true,
      perTopic: [{ topicId: 'T1', score: 3, max: 4 }, { topicId: 'T2', score: 2, max: 2 }],
    });
    for (const status of ['PENDING_SYMBOLIC', 'GRADING_AI', 'PENDING_AI', 'NEEDS_REVIEW', 'UNDETERMINED'] as const) {
      expect(summarizeAttempt([item(), item({ status, score: null })]).final, status).toBe(false);
    }
    expect(summarizeAttempt([item({ status: 'PENDING_AI', score: null })]).gradingStatus).toBe('PENDING_AI');
  });

  it('leaves provisional AI scores out of score, pass and topics, but keeps their max', () => {
    const s = summarizeAttempt([item({ score: 0 }), item({ score: 2, provisional: true, topicIds: ['T2'] })]);
    expect(s).toMatchObject({ final: true, score: 0, maxScore: 4, passed: false, perTopic: [{ topicId: 'T1', score: 0, max: 2 }] });
  });

  it('passes at PASS_RATIO of the maximum, never on an empty attempt', () => {
    expect(isPassed(PASS_RATIO * 10, 10)).toBe(true);
    expect(isPassed(PASS_RATIO * 10 - 0.01, 10)).toBe(false);
    expect(isPassed(0, 0)).toBe(false);
    expect(summarizeAttempt([])).toMatchObject({ final: true, passed: false, perTopic: [] });
  });
});
