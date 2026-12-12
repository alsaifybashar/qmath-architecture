import { describe, expect, it } from 'vitest';
import { gradeItem, gradingStatusOf } from './exam.js';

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
