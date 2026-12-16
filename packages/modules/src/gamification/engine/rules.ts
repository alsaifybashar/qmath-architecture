import type { ConsumedEvent } from '@qmath/events';
import type { StudyEvent } from '../events/handlers.js';

type StudyType = StudyEvent['detailType'];
type Discriminated = { [K in StudyType]: ConsumedEvent<K> }[StudyType];

// The IDs of `ACHIEVEMENTS` in domain/city.ts.
export const FIRST_LESSON = '01JG0A0000000000000000ACH1';
export const FIFTY_EXERCISES = '01JG0A0000000000000000ACH2';
export const FIRST_EXAM_PASSED = '01JG0A0000000000000000ACH3';
export const SEVEN_DAY_STREAK = '01JG0A0000000000000000ACH4';

/** The `category` of `achievement.unlocked`, per achievement ID in `ACHIEVEMENTS`. */
export const CATEGORY: Readonly<Record<string, string>> = {
  [FIRST_LESSON]: 'LESSONS',
  [FIFTY_EXERCISES]: 'EXERCISES',
  [FIRST_EXAM_PASSED]: 'EXAMS',
  [SEVEN_DAY_STREAK]: 'STREAKS',
};

/** Points per credited study action, and the bonus an unlocked achievement adds. */
export const POINTS = { lesson: 10, exercise: 3, examPassed: 30, examTaken: 10, plannerItem: 2, achievement: 20 } as const;

/** Residents per level: every point earned adds one resident, and every 100 residents add a level. */
export const RESIDENTS_PER_LEVEL = 100;

export const levelFor = (population: number): number => 1 + Math.floor(population / RESIDENTS_PER_LEVEL);

/** `add` counts the action; `max` keeps the highest value seen, so out-of-order streak events cannot lower progress. */
export interface ProgressStep {
  achievementId: string;
  mode: 'add' | 'max';
  value: number;
}

/**
 * What one study event earns. `key` is the ledger's `source_event_id`: the credited thing rather than the eventId, so a
 * lesson, an exercise or a planner item pays once however often it is redone, and an exam attempt pays once for its first
 * final grade (ADR-0045). Undefined when the event earns nothing.
 */
export interface Award {
  key?: { id: string; source: StudyType; points: number };
  progress: ProgressStep[];
}

export function award(studyEvent: StudyEvent): Award | undefined {
  const event = studyEvent as Discriminated;
  const user = event.data.userId;
  switch (event.detailType) {
    case 'lesson.completed':
      return {
        key: { id: `lesson:${user}:${event.data.lessonId}`, source: event.detailType, points: POINTS.lesson },
        progress: [{ achievementId: FIRST_LESSON, mode: 'add', value: 1 }],
      };
    case 'exercise.attempted':
      if (!event.data.correct) return undefined;
      return {
        key: { id: `exercise:${user}:${event.data.exerciseId}`, source: event.detailType, points: POINTS.exercise },
        progress: [{ achievementId: FIFTY_EXERCISES, mode: 'add', value: 1 }],
      };
    case 'exam.graded':
      if (!event.data.final) return undefined;
      return {
        key: { id: `exam:${user}:${event.data.attemptId}`, source: event.detailType, points: event.data.passed ? POINTS.examPassed : POINTS.examTaken },
        progress: event.data.passed ? [{ achievementId: FIRST_EXAM_PASSED, mode: 'add', value: 1 }] : [],
      };
    case 'planner.item.completed':
      return { key: { id: `planner:${user}:${event.data.itemId}`, source: event.detailType, points: POINTS.plannerItem }, progress: [] };
    case 'study.streak.updated':
      return { progress: [{ achievementId: SEVEN_DAY_STREAK, mode: 'max', value: event.data.currentDays }] };
  }
}
