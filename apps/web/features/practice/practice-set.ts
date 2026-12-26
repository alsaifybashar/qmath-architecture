import type { AdaptiveComponents, ContentComponents } from '@qmath/contracts/api';
import type { ApiResult } from '../exams/api';
import { call, isGrading, withRetry, type Attempt, type Exercise } from '../exercises/api';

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
  /** When each exercise last had a wrong answer. A later right answer does not undo it, as the solution was on screen. */
  wrong?: Record<string, string>;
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

/** Changes the stored set, unless it left this device meanwhile (a sign-out in another tab). */
export function update(courseId: string, topicId: string | undefined, change: (set: SavedSet) => SavedSet): void {
  const saved = loadSaved(courseId, topicId);
  if (saved) save(courseId, topicId, change(saved));
}

const isGraded = (a: Attempt) => a.status === 'GRADED' || a.status === 'UNDETERMINED';

/** Less than half of the points, as the adaptive module counts it; an unreadable answer has none. */
const isWrong = (a: Attempt) => isGraded(a) && (a.maxScore ? (a.score ?? 0) / a.maxScore < 0.5 : !a.correct);

export const withAnswer = (set: SavedSet, a: Attempt): SavedSet => ({
  ...set,
  results: { ...set.results, [a.exerciseId]: a },
  ...(isWrong(a) ? { wrong: { ...set.wrong, [a.exerciseId]: a.submittedAt } } : {}),
});

export interface Summary {
  right: number;
  graded: number;
  grading: number;
  notGraded: number;
  /** Exercises with a wrong answer, and when. */
  wrong: Map<string, string>;
  /** One of them has a right answer since. */
  retried: boolean;
}

/** Undefined until each of `ids` has an answer. One without a grade counts as neither right nor wrong. */
export function summarise(ids: readonly string[], set: SavedSet): Summary | undefined {
  const answers = ids.flatMap((id) => set.results[id] ?? []);
  if (answers.length === 0 || answers.length < ids.length) return undefined;
  const wrong = new Map(ids.flatMap((id) => (set.wrong?.[id] === undefined ? [] : [[id, set.wrong[id]] as const])));
  const correct = answers.filter((a) => isGraded(a) && a.correct);
  const count = (is: (a: Attempt) => boolean) => answers.filter(is).length;
  return {
    right: correct.filter((a) => !wrong.has(a.exerciseId)).length,
    graded: count(isGraded),
    grading: count((a) => isGrading(a.status)),
    notGraded: count((a) => a.status === 'NOT_GRADED'),
    wrong,
    retried: correct.some((a) => wrong.has(a.exerciseId)),
  };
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
