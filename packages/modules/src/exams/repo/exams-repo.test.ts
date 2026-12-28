import { describe, expect, it } from 'vitest';
import type { Sql } from '@qmath/events';
import { emitExerciseAttempted } from './exams-repo.js';

const ATTEMPT = '01JF9A00000000000000000004';
const ROW = {
  user_id: '01JF8Z3K5M7Q9R2T4V6X8Y0A1B', exercise_id: '01JF9A00000000000000000E01', lesson_id: '01JF9A00000000000000000L01',
  topic_ids: ['01JF9A00000000000000000T01'], type: 'symbolic', correct: false, score: 0, max_score: 2, attempt_no: 3, duration_sec: 42, hints_used: 2,
  created_at: new Date('2026-12-14T09:30:00Z'),
};

function recorder(row: object | undefined) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: (text.includes('as attempt_no') && row ? [row] : []) as R[] };
    },
  };
  const outbox = () => calls.filter((c) => c.text.includes('.outbox (event_id')).map((c) => JSON.parse(c.values[3] as string));
  return { tx, calls, outbox };
}

describe('emitExerciseAttempted', () => {
  it('reads only a final attempt, dates the event when the student answered, and reports UNDETERMINED as 0 of its max', async () => {
    const { tx, calls, outbox } = recorder(ROW);
    await emitExerciseAttempted(tx, ATTEMPT, 'symbolic', { correlationId: '01JF9A0000000000000000C0RR' });
    expect(calls[0]?.text).toContain("x.status in ('GRADED', 'UNDETERMINED')");
    expect(calls[0]?.values).toEqual([ATTEMPT]);
    const [event] = outbox();
    expect(event['detail-type']).toBe('exercise.attempted');
    expect(event.meta).toMatchObject({ correlationId: '01JF9A0000000000000000C0RR', occurredAt: '2026-12-14T09:30:00Z' });
    expect(event.data).toEqual({
      userId: ROW.user_id, exerciseId: ROW.exercise_id, lessonId: ROW.lesson_id, topicIds: ROW.topic_ids, attemptNo: 3,
      answerType: 'symbolic', gradingMode: 'symbolic', correct: false, score: 0, maxScore: 2, durationSec: 42, hintsUsed: 2,
    });
  });

  it('emits nothing when the attempt is not final or its exercise has no lesson', async () => {
    for (const row of [undefined, { ...ROW, lesson_id: null }]) {
      const { tx, outbox } = recorder(row);
      await emitExerciseAttempted(tx, ATTEMPT, 'auto', { correlationId: '01JF9A0000000000000000C0RR' });
      expect(outbox()).toEqual([]);
    }
  });
});
