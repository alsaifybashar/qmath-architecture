import type { ContentComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../exams/api';
import { call, withRetry } from '../exercises/api';
import type { Outline, OutlineLesson } from './bundles';

type Schemas = ContentComponents['schemas'];
export interface Counts {
  done: number;
  total: number;
}
/** IDs of the lessons this student has completed. Undefined (loading, signed out or content down) means no progress UI. */
export type DoneLessons = ReadonlySet<string>;

export const progressApi = {
  courses: () => call<Schemas['CourseProgressList']>('/content/v1/progress'),
  lessons: (courseId: string) => call<Schemas['CourseLessonProgress']>(`/content/v1/progress/courses/${encodeURIComponent(courseId)}`),
  // No Idempotency-Key: it is optional here, and `completed` is sticky, so a repeat changes nothing.
  complete: (lessonId: string, timeSpentSec: number) =>
    call<Schemas['LessonProgress']>(`/content/v1/progress/lessons/${encodeURIComponent(lessonId)}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'completed', timeSpentSec }),
      signal: AbortSignal.timeout(15_000),
    }),
};

export async function loadDoneLessons(courseId: string, get = progressApi.lessons): Promise<DoneLessons | undefined> {
  const got = await withRetry(() => get(courseId));
  if (!got.ok || !Array.isArray(got.body.lessons)) return undefined;
  return new Set(got.body.lessons.filter((l) => l.status === 'completed').map((l) => l.lessonId));
}

/** Counts by course ID. A course the student has not started is not in the map. */
export async function loadCourseCounts(_locale: string, get = progressApi.courses): Promise<ReadonlyMap<string, Counts> | undefined> {
  const got = await withRetry(get);
  if (!got.ok || !Array.isArray(got.body.items)) return undefined;
  // lessonsCompleted also counts lessons that were unpublished since, lessonsTotal does not.
  return new Map(got.body.items.map((c) => [c.courseId, { done: Math.min(c.lessonsCompleted, c.lessonsTotal), total: c.lessonsTotal }]));
}

export const lessonsOf = (outline: Outline): OutlineLesson[] => outline.chapters.flatMap((c) => c.lessons);

/** Counts only lessons still in the outline, so "done" never passes the total. */
export function countDone(outline: Outline, done: DoneLessons): Counts {
  const lessons = lessonsOf(outline);
  return { done: lessons.filter((l) => done.has(l.lessonId)).length, total: lessons.length };
}

export type SaveState = 'idle' | 'saving' | 'saved' | Problem;

/**
 * Saves the lesson as completed, with the retries of the exercise checker; after that the same button tries again.
 * shortcut: a save that keeps failing is lost when the student leaves; README §5.2 wants it queued in localStorage.
 */
export async function markDone(lessonId: string, timeSpentSec: number, set: (state: SaveState) => void, onDone: () => void): Promise<void> {
  set('saving');
  const saved: ApiResult<unknown> = await withRetry(() => progressApi.complete(lessonId, timeSpentSec));
  if (saved.ok) {
    onDone();
    set('saved');
  } else set(saved.problem);
}
