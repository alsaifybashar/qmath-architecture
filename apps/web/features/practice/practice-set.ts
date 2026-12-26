import type { AdaptiveComponents, ContentComponents } from '@qmath/contracts/api';
import type { ApiResult } from '../exams/api';
import { call, withRetry, type Attempt, type Exercise } from '../exercises/api';

export const SET_SIZE = 5;
/** More than a set shows, because content leaves out the exercises the student cannot open (ADR-0055). */
const POOL = 50;

type Pick = AdaptiveComponents['schemas']['PracticeSet'];

export const practiceApi = {
  pick: (courseId: string, topicId: string | undefined) =>
    call<Pick>('/adaptive/v1/practice-sets', { method: 'POST', body: JSON.stringify({ courseId, ...(topicId === undefined ? {} : { topicId }), size: POOL, focus: 'weak' }) }),
  exercises: (ids: readonly string[]) => call<ContentComponents['schemas']['ExerciseList']>(`/content/v1/exercises?ids=${ids.map(encodeURIComponent).join(',')}`),
};

/** The set as kept on this device, so a reload in the middle loses neither the exercises nor the results. */
export interface SavedSet {
  exerciseIds: string[];
  results: Record<string, Attempt>;
  /** The student had attempted every exercise in it before. */
  repeats: boolean;
}

export interface PracticeSet {
  exercises: Exercise[];
  saved: SavedSet;
}

/** Under the prefix of the exercise drafts, so signing out clears both (features/exams/answers.ts). */
const storageKey = (courseId: string, topicId: string | undefined) => `qm:exam:practice:${courseId}:${topicId ?? ''}`;

export function loadSaved(courseId: string, topicId: string | undefined): SavedSet | undefined {
  try {
    const saved = JSON.parse(globalThis.localStorage.getItem(storageKey(courseId, topicId)) ?? 'null') as SavedSet | null;
    return saved && Array.isArray(saved.exerciseIds) && typeof saved.results === 'object' && saved.results !== null ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function save(courseId: string, topicId: string | undefined, set: SavedSet): void {
  try {
    globalThis.localStorage.setItem(storageKey(courseId, topicId), JSON.stringify(set));
  } catch {
    // Storage full or blocked: the set works, but a reload starts a new one.
  }
}

/** A new set: exercises the student has not attempted first, and those of the `previous` set last. */
export async function newSet(courseId: string, topicId: string | undefined, previous: SavedSet | undefined, api = practiceApi): Promise<ApiResult<PracticeSet>> {
  const picked = await withRetry(() => api.pick(courseId, topicId));
  if (!picked.ok) return picked;
  const { itemIds, unattemptedCount } = picked.body;
  // An attempt reaches the adaptive module some seconds later; this device already knows its own.
  const done = new Set(Object.keys(previous?.results ?? {}));
  const fresh = new Set(itemIds.slice(0, unattemptedCount).filter((id) => !done.has(id)));
  const rank = (id: string) => (fresh.has(id) ? 0 : done.has(id) ? 2 : 1);
  const read = itemIds.length === 0 ? undefined : await withRetry(() => api.exercises([...itemIds].sort((a, b) => rank(a) - rank(b))));
  if (read && !read.ok) return read;
  const exercises = read?.body.items.slice(0, SET_SIZE) ?? [];
  const exerciseIds = exercises.map((e) => e.exerciseId);
  return { ok: true, status: 200, body: { exercises, saved: { exerciseIds, results: {}, repeats: !exerciseIds.some((id) => fresh.has(id)) } } };
}

/** The saved set while an exercise in it is still unanswered, else a new one. */
export async function openSet(courseId: string, topicId: string | undefined, saved: SavedSet | undefined, api = practiceApi): Promise<ApiResult<PracticeSet>> {
  if (saved?.exerciseIds.some((id) => !saved.results[id])) {
    const read = await withRetry(() => api.exercises(saved.exerciseIds));
    if (!read.ok) return read;
    if (read.body.items.length > 0) return { ok: true, status: 200, body: { exercises: read.body.items, saved } };
  }
  return newSet(courseId, topicId, saved, api);
}
