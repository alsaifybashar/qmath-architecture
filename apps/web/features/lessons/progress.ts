import type { ContentComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../exams/api';
import { call, withRetry } from '../exercises/api';
import type { Outline, OutlineLesson } from './bundles';
import { canWait, dequeue, enqueue, flushQueue } from './save-queue';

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
  await flushQueue(progressApi.complete);
  const got = await withRetry(() => get(courseId));
  if (!got.ok || !Array.isArray(got.body.lessons)) return undefined;
  return new Set(got.body.lessons.filter((l) => l.status === 'completed').map((l) => l.lessonId));
}

/** Counts by course ID. A course the student has not started is not in the map. */
export async function loadCourseCounts(_locale: string, get = progressApi.courses): Promise<ReadonlyMap<string, Counts> | undefined> {
  await flushQueue(progressApi.complete);
  const got = await withRetry(get);
  if (!got.ok || !Array.isArray(got.body.items)) return undefined;
  return new Map(got.body.items.map((c) => [c.courseId, { done: c.lessonsCompleted, total: c.lessonsTotal }]));
}

export const lessonsOf = (outline: Outline): OutlineLesson[] => outline.chapters.flatMap((c) => c.lessons);

/** Counts only lessons still in the outline, so "done" never passes the total. */
export function countDone(outline: Outline, done: DoneLessons): Counts {
  const lessons = lessonsOf(outline);
  return { done: lessons.filter((l) => done.has(l.lessonId)).length, total: lessons.length };
}

export type SaveState = 'idle' | 'saving' | 'saved' | (Problem & { queued?: boolean });

/**
 * Saves the lesson as completed, with the retries of the exercise checker; after that it waits on
 * this device for the next course or lesson page (README §5.2), and the same button tries again.
 */
export async function markDone(lessonId: string, timeSpentSec: number, set: (state: SaveState) => void, onDone: () => void): Promise<void> {
  set('saving');
  const saved: ApiResult<unknown> = await withRetry(() => progressApi.complete(lessonId, timeSpentSec));
  if (saved.ok) {
    dequeue(lessonId);
    onDone();
    set('saved');
  } else set(canWait(saved.problem) && (await enqueue(lessonId, timeSpentSec)) ? { ...saved.problem, queued: true } : saved.problem);
}
