import type { EventData } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { BKT, traceMastery } from './bkt.js';
import { applyExamGraded, applyExerciseAttempt, applyLessonCompleted, applyStreak } from './mastery.js';

const NOW = Date.parse('2026-12-13T10:00:00Z');
const AT = new Date(NOW).toISOString();
const USER = '01JF9A00000000000000000001';
const COURSE = '01JF9A0000000000000000000C';
const T1 = '01JF9A00000000000000000T01';
const T2 = '01JF9A00000000000000000T02';
const EX = '01JF9A0000000000000000000E';
const LESSON = '01JF9A0000000000000000000L';

/** A transaction whose queries answer from `respond`; records every query. */
function fakeTx(respond: (text: string, values: readonly unknown[]) => unknown[] | Error = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      const rows = respond(text, values);
      if (rows instanceof Error) throw rows;
      return { rows: rows as R[] };
    },
  };
  return { tx, calls, find: (fragment: string) => calls.find((c) => c.text.includes(fragment)) };
}

const attempt = (over: Partial<EventData<'exercise.attempted'>> = {}): EventData<'exercise.attempted'> => ({
  userId: USER,
  exerciseId: EX,
  lessonId: LESSON,
  topicIds: [T1, T2],
  attemptNo: 1,
  answerType: 'numeric',
  gradingMode: 'auto',
  correct: true,
  score: 1,
  maxScore: 1,
  durationSec: 90,
  hintsUsed: 0,
  ...over,
});

const graded = (over: Partial<EventData<'exam.graded'>> = {}): EventData<'exam.graded'> => ({
  userId: USER,
  attemptId: '01JF9A0000000000000000000A',
  templateId: '01JF9A0000000000000000000T',
  courseId: COURSE,
  score: 6,
  maxScore: 10,
  passed: true,
  durationSec: 1800,
  attemptNo: 1,
  final: true,
  perTopic: [{ topicId: T1, score: 4, max: 4 }, { topicId: T2, score: 0, max: 6 }],
  ...over,
});

describe('applyExerciseAttempt', () => {
  const known = (text: string) => {
    if (text.includes('from adaptive.topic_items')) return [{ course_id: COURSE }];
    if (text.includes('for update')) return [{ topic_id: T1, mastery: '0.3000' }, { topic_id: T2, mastery: 0.8 }];
    return [];
  };

  it('records the activity, traces every topic and reports the change for profile.mastery.updated', async () => {
    const { tx, find } = fakeTx(known);
    const change = await applyExerciseAttempt(tx, attempt(), AT);
    expect(find('adaptive.habits')?.values).toEqual([USER, AT, 0]);
    expect(find('on conflict (user_id, topic_id) do nothing')?.values).toEqual([USER, [T1, T2], COURSE, BKT.prior, AT]);
    const m1 = traceMastery(0.3, 1);
    const m2 = traceMastery(0.8, 1);
    expect(change).toEqual({
      userId: USER,
      courseId: COURSE,
      topics: [
        { topicId: T1, mastery: m1, delta: Math.round((m1 - 0.3) * 1e4) / 1e4 },
        { topicId: T2, mastery: m2, delta: Math.round((m2 - 0.8) * 1e4) / 1e4 },
      ],
    });
    expect(find('update adaptive.mastery m')?.values).toEqual([USER, [T1, T2], [m1, m2], [1, 1], AT, true]);
    expect(find('adaptive.practice_days')?.values).toEqual([USER, [T1, T2], [false, false], AT]);
  });

  it('counts the misses only for a first exercise attempt, and not for an older event than the stored one', async () => {
    const { tx, find } = fakeTx(known);
    await applyExerciseAttempt(tx, attempt({ score: 0, correct: false }), AT);
    const update = find('update adaptive.mastery m');
    expect(update?.values.at(-1)).toBe(true);
    expect(update?.text).toContain('misses = case when not $6::boolean or $5::timestamptz < m.source_event_at then m.misses when u.correct = 0 then m.misses + 1 else 0 end');
    const exam = fakeTx((text) => (text.includes('returning 1') ? [{}] : text.includes('for update') ? [{ topic_id: T1, mastery: 0.3 }] : []));
    await applyExamGraded(exam.tx, graded(), AT);
    expect(exam.find('update adaptive.mastery m')?.values.at(-1)).toBe(false);
  });

  it('leaves the misses alone for a repeat attempt', async () => {
    const { tx, calls } = fakeTx(known);
    await applyExerciseAttempt(tx, attempt({ attemptNo: 2, score: 0, correct: false }), AT);
    expect(calls.some((c) => c.text.includes('misses'))).toBe(false);
  });

  it('marks the day active but adds no study seconds, whatever durationSec the exercise carries (LRN-58)', async () => {
    for (const durationSec of [0, 90, 3600]) {
      const { tx, find } = fakeTx(known);
      await applyExerciseAttempt(tx, attempt({ durationSec }), AT);
      expect(find('adaptive.habits')?.values).toEqual([USER, AT, 0]);
    }
  });

  it('counts a later attempt as activity but not as evidence: the solution was already shown', async () => {
    const { tx, calls, find } = fakeTx(known);
    expect(await applyExerciseAttempt(tx, attempt({ attemptNo: 2 }), AT)).toBeUndefined();
    expect(find('adaptive.habits')?.values).toEqual([USER, AT, 0]);
    expect(find('insert into adaptive.attempted_exercises')?.values).toEqual([USER, EX, null, AT]);
    // The only write to mastery is the time of the practice, for a due review; never the value.
    const mastery = calls.filter((c) => c.text.includes('adaptive.mastery') || c.text.includes('adaptive.topic_items'));
    expect(mastery.map((c) => c.values)).toEqual([[USER, [T1, T2], AT]]);
    expect(mastery[0]?.text).toMatch(/set source_event_at = greatest\(source_event_at, \$3::timestamptz\) where/);
  });

  it('records a repeat as practice too, right or wrong, without a mastery value', async () => {
    for (const score of [1, 0]) {
      const { tx, find } = fakeTx(known);
      await applyExerciseAttempt(tx, attempt({ attemptNo: 2, topicIds: [T1, 'algebra'], correct: score === 1, score }), AT);
      expect(find('adaptive.practice_days')?.values).toEqual([USER, [T1], [score === 0], AT]);
      expect(find('insert into adaptive.mastery')).toBeUndefined();
    }
  });

  it('stores the time of a wrong answer (less than half of the points) or of a right one, at every attempt', async () => {
    for (const attemptNo of [1, 2]) {
      for (const [score, maxScore, times] of [[1, 4, [AT, null]], [2, 4, [null, AT]], [0, 0, [null, AT]]] as const) {
        const { tx, find } = fakeTx(known);
        await applyExerciseAttempt(tx, attempt({ attemptNo, score, maxScore }), AT);
        expect(find('insert into adaptive.attempted_exercises')?.values).toEqual([USER, EX, ...times]);
      }
    }
  });

  it('scores partial credit by the share of points', async () => {
    const { tx } = fakeTx(known);
    const change = await applyExerciseAttempt(tx, attempt({ correct: false, score: 1, maxScore: 4 }), AT);
    expect(change?.topics[0]?.mastery).toBe(traceMastery(0.3, 0.25));
  });

  it('weighs a right answer by the hints used, never a wrong one, and keeps it counted as right (LRN-59)', async () => {
    const run = async (over: Partial<EventData<'exercise.attempted'>>) => {
      const { tx, find } = fakeTx(known);
      const change = await applyExerciseAttempt(tx, attempt(over), AT);
      return { m: change?.topics[0]?.mastery, find };
    };
    const none = await run({ hintsUsed: 0 });
    expect(none.m).toBe(traceMastery(0.3, 1));
    for (const [hintsUsed, e] of [[1, 0.8], [2, 0.6], [3, 0.4], [9, 0.4]] as const) {
      const r = await run({ hintsUsed });
      expect(r.m).toBe(traceMastery(0.3, e));
      expect(r.m).toBeLessThan(none.m ?? 0);
      expect(r.find('update adaptive.mastery m')?.values[3]).toEqual([1, 1]);
      expect(r.find('adaptive.practice_days')?.values).toEqual([USER, [T1, T2], [false, false], AT]);
    }
    const { hintsUsed: _old, ...old } = attempt();
    expect((await run(old)).m).toBe(none.m);
    const wrong = { correct: false, score: 0 };
    expect((await run({ ...wrong, hintsUsed: 3 })).m).toBe((await run({ ...wrong, hintsUsed: 0 })).m);
    expect((await run({ durationSec: 3600 })).m).toBe(none.m);
    expect((await run({ attemptNo: 2, hintsUsed: 2 })).m).toBeUndefined();
    expect((await run({ correct: false, score: 1, maxScore: 4, hintsUsed: 3 })).m).toBe(traceMastery(0.3, 0.25));
  });

  it('treats a share that is 1 up to float error as fully right (LRN-59)', async () => {
    const { tx } = fakeTx(known);
    const change = await applyExerciseAttempt(tx, attempt({ score: 0.3, maxScore: 0.1 + 0.2, hintsUsed: 2 }), AT);
    expect(change?.topics[0]?.mastery).toBe(traceMastery(0.3, 0.6));
  });

  it('throws, so the message retries, while the exercise is not in the topic graph', async () => {
    const { tx, find } = fakeTx();
    await expect(applyExerciseAttempt(tx, attempt(), AT)).rejects.toThrow(/topic graph/);
    expect(find('adaptive.mastery')).toBeUndefined();
  });

  it('ignores topic IDs that are not ULIDs and writes no mastery when none is left', async () => {
    const { tx, find } = fakeTx(known);
    expect(await applyExerciseAttempt(tx, attempt({ topicIds: ['algebra'] }), AT)).toBeUndefined();
    expect(find('adaptive.mastery')).toBeUndefined();
  });
});

describe('applyExamGraded', () => {
  const rows = (summaryRows: unknown[]) => (text: string) => {
    if (text.includes('adaptive.exam_summaries')) return summaryRows;
    if (text.includes('for update')) return [{ topic_id: T1, mastery: 0.3 }, { topic_id: T2, mastery: 0.3 }];
    return [];
  };

  it('traces per-topic scores when the attempt first turns final', async () => {
    const { tx, find } = fakeTx(rows([{}]));
    const change = await applyExamGraded(tx, graded(), AT);
    expect(find('adaptive.exam_summaries')?.text).toContain('not s.final');
    expect(change?.topics.map((t) => t.mastery)).toEqual([traceMastery(0.3, 1), traceMastery(0.3, 0)]);
  });

  it('keeps a provisional grade without touching mastery', async () => {
    const { tx, find } = fakeTx(rows([{}]));
    expect(await applyExamGraded(tx, graded({ final: false }), AT)).toBeUndefined();
    expect(find('adaptive.mastery')).toBeUndefined();
  });

  it('does not count an attempt twice once it is final (the summary upsert changes nothing)', async () => {
    const { tx, find } = fakeTx(rows([]));
    expect(await applyExamGraded(tx, graded(), AT)).toBeUndefined();
    expect(find('adaptive.mastery')).toBeUndefined();
    expect(find('adaptive.habits')).toBeUndefined();
  });

  it('skips an exam with no points instead of failing the check constraint', async () => {
    const { tx, calls } = fakeTx();
    expect(await applyExamGraded(tx, graded({ score: 0, maxScore: 0 }), AT)).toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

describe('applyLessonCompleted', () => {
  it('records the time and seeds the lesson topics at the prior, keeping existing mastery', async () => {
    const { tx, find } = fakeTx();
    await applyLessonCompleted(tx, { userId: USER, courseId: COURSE, lessonId: LESSON, topicIds: [T1, 'intro'], timeSpentSec: 600, completedAt: AT, locale: 'sv' });
    expect(find('adaptive.habits')?.values).toEqual([USER, AT, 600]);
    expect(find('do nothing')?.values).toEqual([USER, [T1], COURSE, BKT.prior, AT]);
    // Reading is not practice, so the topic does not come back for review.
    expect(find('adaptive.practice_days')).toBeUndefined();
  });
});

describe('applyStreak', () => {
  it('upserts with a date guard and keeps longest ≥ current', async () => {
    const { tx, calls } = fakeTx();
    await applyStreak(tx, { userId: USER, currentDays: 4, longestDays: 9, date: '2026-12-13' });
    expect(calls[0]?.text).toContain('d.streak_date <= excluded.streak_date');
    expect(calls[0]?.text).toContain('greatest($2::int, $3::int)');
    expect(calls[0]?.values).toEqual([USER, 4, 9, '2026-12-13']);
  });
});
