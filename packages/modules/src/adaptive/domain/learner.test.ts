import { describe, expect, it } from 'vitest';
import { progressOf, reasonText, selectPracticeItems, strengthsAndWeaknesses, studyHabits } from './learner.js';

describe('strengthsAndWeaknesses', () => {
  it('splits at 0.7 and 0.4, best and weakest first, five at most', () => {
    const topics = [0.9, 0.75, 0.5, 0.39, 0.1, 0.7].map((mastery, i) => ({ topicId: `T${i}`, mastery }));
    const { strengths, weaknesses } = strengthsAndWeaknesses(topics);
    expect(strengths.map((t) => t.mastery)).toEqual([0.9, 0.75, 0.7]);
    expect(weaknesses.map((t) => t.mastery)).toEqual([0.1, 0.39]);
    const many = Array.from({ length: 8 }, (_, i) => ({ topicId: `T${i}`, mastery: 0.9 }));
    expect(strengthsAndWeaknesses(many).strengths).toHaveLength(5);
  });
});

describe('studyHabits', () => {
  it('counts every day as active, untimed exercise-only days too, and the mean of timed sessions in minutes', () => {
    expect(studyHabits([{ sessions: 2, active_seconds: 1800 }, { sessions: 1, active_seconds: 900 }, { sessions: 0, active_seconds: 0 }])).toEqual({
      activeDaysLast30: 3,
      avgSessionMin: 15,
    });
    expect(studyHabits([])).toEqual({ activeDaysLast30: 0, avgSessionMin: 0 });
  });
});

describe('progressOf', () => {
  it('keeps a contract-shaped progress series and ignores anything else', () => {
    expect(progressOf({ progress: [{ date: '2026-12-01', mastery: 0.4, extra: 1 }] })).toEqual([{ date: '2026-12-01', mastery: 0.4 }]);
    expect(progressOf({ progress: [{ date: 'x', mastery: 2 }] })).toEqual([]);
    expect(progressOf(undefined)).toEqual([]);
  });
});

describe('reasonText', () => {
  it('falls back to a generic bilingual reason', () => {
    expect(reasonText('WEAK_TOPIC').sv).toContain('Öva');
    expect(reasonText('SOMETHING_NEW')).toEqual({ en: 'Recommended for you', sv: 'Rekommenderat för dig' });
  });
});

describe('selectPracticeItems', () => {
  const items = [
    { item_id: 'A', topic_ids: ['t1'] },
    { item_id: 'B', topic_ids: ['t2'] },
    { item_id: 'C', topic_ids: ['t3'] },
    { item_id: 'D', topic_ids: ['t1', 't4'] },
  ];
  const mastery = new Map([
    ['t1', 0.9],
    ['t2', 0.1],
    ['t3', 0.5],
    ['t4', 0.2],
  ]);
  const none = new Set<string>();
  const fixed = () => 0;

  it('weak focus takes the lowest-mastery items, judging an item by its weakest topic', () => {
    expect(selectPracticeItems(items, mastery, none, 2, 'weak', fixed)).toEqual(['B', 'D']);
  });

  it('treats an unpractised topic as the prior', () => {
    expect(selectPracticeItems([{ item_id: 'X', topic_ids: ['new'] }, ...items], mastery, none, 3, 'weak', fixed)).toEqual(['B', 'D', 'X']);
  });

  it('mixed focus takes half weakest and the rest at random, and never more than exist', () => {
    let n = 0;
    const seq = () => [0, 0, 0, 0, 0.9, 0.1][n++ % 6] ?? 0;
    expect(selectPracticeItems(items, mastery, none, 3, 'mixed', seq)).toEqual(['B', 'D', 'A']);
    expect(selectPracticeItems(items, mastery, none, 10, 'mixed', fixed)).toHaveLength(4);
    expect(selectPracticeItems([], mastery, none, 5, 'weak', fixed)).toEqual([]);
  });

  it('puts items never attempted before all others, in both halves of a mixed set', () => {
    expect(selectPracticeItems(items, mastery, new Set(['B', 'D']), 3, 'weak', fixed)).toEqual(['C', 'A', 'B']);
    expect(selectPracticeItems(items, mastery, new Set(['A', 'B', 'D']), 4, 'mixed', fixed)).toEqual(['C', 'B', 'D', 'A']);
    let n = 0;
    const seq = () => [0, 0, 0, 0, 0.1, 0.9][n++ % 6] ?? 0;
    expect(selectPracticeItems(items, mastery, new Set(['A']), 4, 'mixed', seq)).toEqual(['B', 'D', 'C', 'A']);
  });
});
