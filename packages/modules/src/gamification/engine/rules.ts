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
export const POINTS = { lesson: 10, exercise: 3, examPassed: 30, examTaken: 10, plannerItem: 2, achievement: 20, repeat: 2, strongTopic: 15 } as const;

/** Mastery from which a topic is strong, as in adaptive. */
const STRONG = 0.7;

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
 * One award. `id` is the ledger's `source_event_id`: the credited thing rather than the eventId, so a lesson, an exercise
 * or a planner item pays once however often it is redone, and an exam attempt pays once for its first final grade (ADR-0045).
 */
export interface Credit {
  id: string;
  source: StudyType | 'focus.session' | 'achievement.unlocked';
  points: number;
  topics?: string[];
  /** Counts towards the daily cap on what students report themselves (ADR-0059). */
  selfReported?: boolean;
  /** Pays `POINTS.repeat` when done again in another week. */
  repeatable?: boolean;
}

/** What one study event earns; undefined when it earns nothing. */
export interface Award {
  credits: Credit[];
  progress: ProgressStep[];
}

export function award(studyEvent: StudyEvent): Award | undefined {
  const event = studyEvent as Discriminated;
  const user = event.data.userId;
  switch (event.detailType) {
    case 'lesson.completed':
      return {
        credits: [{ id: `lesson:${user}:${event.data.lessonId}`, source: event.detailType, points: POINTS.lesson, topics: event.data.topicIds }],
        progress: [{ achievementId: FIRST_LESSON, mode: 'add', value: 1 }],
      };
    case 'exercise.attempted':
      if (!event.data.correct) return undefined;
      return {
        credits: [
          { id: `exercise:${user}:${event.data.exerciseId}`, source: event.detailType, points: POINTS.exercise, topics: event.data.topicIds, repeatable: true },
        ],
        progress: [{ achievementId: FIFTY_EXERCISES, mode: 'add', value: 1 }],
      };
    case 'exam.graded':
      if (!event.data.final) return undefined;
      return {
        credits: [
          {
            id: `exam:${user}:${event.data.attemptId}`,
            source: event.detailType,
            points: event.data.passed ? POINTS.examPassed : POINTS.examTaken,
            topics: event.data.perTopic.map((t) => t.topicId),
          },
        ],
        progress: event.data.passed ? [{ achievementId: FIRST_EXAM_PASSED, mode: 'add', value: 1 }] : [],
      };
    case 'planner.item.completed':
      return {
        credits: [{ id: `planner:${user}:${event.data.itemId}`, source: event.detailType, points: POINTS.plannerItem, selfReported: true }],
        progress: [],
      };
    case 'profile.mastery.updated': {
      const strong = event.data.topics.filter((t) => t.mastery >= STRONG);
      if (strong.length === 0) return undefined;
      return {
        credits: strong.map(({ topicId }) => ({ id: `mastery:${user}:${topicId}`, source: event.detailType, points: POINTS.strongTopic, topics: [topicId] })),
        progress: [],
      };
    }
    case 'study.streak.updated':
      return { credits: [], progress: [{ achievementId: SEVEN_DAY_STREAK, mode: 'max', value: event.data.currentDays }] };
  }
}
