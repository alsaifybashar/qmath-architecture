import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { ACHIEVEMENTS } from '../domain/city.js';
import type { StudyEvent } from '../events/handlers.js';
import { CATEGORY, POINTS, award, levelFor } from './rules.js';

const USER = eventFixtures['lesson.completed'].data.userId;

function study<K extends StudyEvent['detailType']>(detailType: K, data: Partial<(typeof eventFixtures)[K]['data']> = {}): StudyEvent {
  const f = eventFixtures[detailType];
  return { detailType, source: 'qmath.test', meta: f.meta, data: { ...f.data, ...data } } as unknown as StudyEvent;
}

describe('levelFor', () => {
  it('adds a level per 100 residents', () => {
    expect([0, 99, 100, 250].map(levelFor)).toEqual([1, 1, 2, 3]);
  });
});

describe('CATEGORY', () => {
  it('has a category for exactly the defined achievements', () => {
    expect(Object.keys(CATEGORY).sort()).toEqual(ACHIEVEMENTS.map((a) => a.achievementId).sort());
  });
});

describe('award', () => {
  it('credits a lesson once per lesson, not per event', () => {
    expect(award(study('lesson.completed'))?.key).toEqual({ id: `lesson:${USER}:les_01JF9A0003`, source: 'lesson.completed', points: POINTS.lesson });
  });

  it('credits only correct exercises, once per exercise', () => {
    expect(award(study('exercise.attempted', { correct: false }))).toBeUndefined();
    expect(award(study('exercise.attempted'))?.key?.id).toBe(`exercise:${USER}:exe_01JF9A0005`);
  });

  it('credits an exam attempt on its final grade only, keyed on the attempt (ADR-0045)', () => {
    expect(award(study('exam.graded', { final: false }))).toBeUndefined();
    expect(award(study('exam.graded'))).toMatchObject({ key: { id: `exam:${USER}:att_01JF9A0006`, points: POINTS.examPassed }, progress: [{ mode: 'add' }] });
    expect(award(study('exam.graded', { passed: false }))).toMatchObject({ key: { points: POINTS.examTaken }, progress: [] });
  });

  it('a streak earns no points and keeps its highest value', () => {
    expect(award(study('study.streak.updated'))).toEqual({ progress: [{ achievementId: '01JG0A0000000000000000ACH4', mode: 'max', value: 6 }] });
  });

  it('credits a planner item once per item', () => {
    expect(award(study('planner.item.completed'))?.key).toMatchObject({ id: `planner:${USER}:itm_01JF9A000D`, points: POINTS.plannerItem });
  });
});
