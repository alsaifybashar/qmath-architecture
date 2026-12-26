import type { EventData } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { BKT, traceMastery } from './bkt.js';
import { applyExamGraded, applyExerciseAttempt, applyLessonCompleted, applyStreak } from './mastery.js';

const NOW = Date.parse('2026-12-13T10:00:00Z');
const AT = new Date(NOW).toISOString();
const DAY = 86_400_000;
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
    if (text.includes('for update')) return [
        { topic_id: T1, mastery: '0.3000', attempts: 0, review_days: 1, source_event_at: new Date(NOW - 30 * DAY) },
        { topic_id: T2, mastery: 0.8, attempts: 3, review_days: 7, source_event_at: new Date(NOW - 7 * DAY) },
      ];
    return [];
  };

  it('records the activity, traces every topic and reports the change for profile.mastery.updated', async () => {
    const { tx, find } = fakeTx(known);
    const change = await applyExerciseAttempt(tx, attempt(), AT);
    expect(find('adaptive.habits')?.values).toEqual([USER, AT, 90]);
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
    expect(find('update adaptive.mastery m')?.values).toEqual([USER, [T1, T2], [m1, m2], [1, 1], AT, [5, 14]]);
  });

  it('counts a later attempt as activity but not as evidence: the solution was already shown', async () => {
    const { tx, calls, find } = fakeTx(known);
    expect(await applyExerciseAttempt(tx, attempt({ attemptNo: 2 }), AT)).toBeUndefined();
    expect(find('adaptive.habits')?.values).toEqual([USER, AT, 90]);
    expect(find('insert into adaptive.attempted_exercises')?.values).toEqual([USER, EX]);
    // The only write to mastery is the time of the practice and the next review; never the value.
    const mastery = calls.filter((c) => c.text.includes('adaptive.mastery') || c.text.includes('adaptive.topic_items'));
    expect(mastery.map((c) => c.values)).toEqual([[USER, [T1, T2]], [USER, [T1, T2], AT, [1, 14]]]);
    expect(mastery[1]?.text).toMatch(/set source_event_at = greatest\(m\.source_event_at, \$3::timestamptz\), review_days = u\.review_days\s+from/);
  });

  it('brings a topic back the next day after a wrong answer, also on a repeat', async () => {
    for (const attemptNo of [1, 2]) {
      const { tx, calls } = fakeTx(known);
      await applyExerciseAttempt(tx, attempt({ attemptNo, correct: false, score: 0 }), AT);
      expect(calls.find((c) => c.text.includes('update adaptive.mastery'))?.values.at(-1)).toEqual([1, 1]);
    }
  });

  it('scores partial credit by the share of points', async () => {
    const { tx } = fakeTx(known);
    const change = await applyExerciseAttempt(tx, attempt({ correct: false, score: 1, maxScore: 4 }), AT);
    expect(change?.topics[0]?.mastery).toBe(traceMastery(0.3, 0.25));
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
    if (text.includes('for update')) return [T1, T2].map((topic_id) => ({ topic_id, mastery: 0.3, attempts: 0, review_days: 1, source_event_at: AT }));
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
