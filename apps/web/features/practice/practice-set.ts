import type { AdaptiveComponents, ContentComponents } from '@qmath/contracts/api';
import { draftTime, isOthersDraft, storedTime } from '../exams/answers';
import type { ApiResult } from '../exams/api';
import { call, isGrading, withRetry, type Attempt, type Exercise } from '../exercises/api';

export const SET_SIZE = 5;
/** More than a set shows, because content leaves out the exercises the student cannot open (ADR-0055). */
const POOL = 50;

type Pick = AdaptiveComponents['schemas']['PracticeSet'];

/** How long a page waits for its exercises before it offers "Try again". */
export const READ_MS = 10_000;

/** `withRetry`, but without a wait once `signal` has aborted. */
export const retryUntil = <T>(signal: AbortSignal, request: (init: RequestInit) => Promise<ApiResult<T>>) =>
  withRetry(
    () => request({ signal }),
    (ms) =>
      new Promise((resolve) => {
        if (signal.aborted) return resolve();
        setTimeout(resolve, ms);
        signal.addEventListener('abort', () => resolve(), { once: true });
      }),
  );

export const practiceApi = {
  pick: (courseId: string, topicId: string | undefined, init: RequestInit = {}) =>
    call<Pick>('/adaptive/v1/practice-sets', { ...init, method: 'POST', body: JSON.stringify({ courseId, ...(topicId === undefined ? {} : { topicId }), size: POOL, focus: 'weak' }) }),
  exercises: (ids: readonly string[], init: RequestInit = {}) => call<ContentComponents['schemas']['ExerciseList']>(`/content/v1/exercises?ids=${ids.map(encodeURIComponent).join(',')}`, init),
};

/** The set as kept on this device, so a reload in the middle loses neither the exercises nor the results. */
export interface SavedSet {
  exerciseIds: string[];
  results: Record<string, Attempt>;
  /** The student had attempted every exercise in it before. */
  repeats: boolean;
  /** When each exercise last had a wrong answer. A later right answer does not undo it, as the student could open the solution. */
  wrong?: Record<string, string>;
  /** Answers still being graded when the student answered the same exercise again. Each counts for the review too. */
  waiting?: Attempt[];
  /** The student has answered in it, and has not seen its result yet: a finished set stays until then. */
  unseen?: boolean;
  /** The student it belongs to, because a session can end without a sign-out. Only compared on this device. */
  owner?: string;
  /** When it was stored, on this device's clock. */
  at?: number;
}

export interface PracticeSet {
  exercises: Exercise[];
  saved: SavedSet;
}

/** Under the prefix of the exercise drafts, so signing out clears both (features/exams/answers.ts). */
const PREFIX = 'qm:exam:practice:';
const storageKey = (courseId: string, topicId: string | undefined) => `${PREFIX}${courseId}:${topicId ?? ''}`;

function read(key: string): SavedSet | undefined {
  try {
    const saved = JSON.parse(globalThis.localStorage.getItem(key) ?? 'null') as SavedSet | null;
    return saved && Array.isArray(saved.exerciseIds) && typeof saved.results === 'object' && saved.results !== null ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** The set whoever owns it, for a page that does not know the student yet. */
export const loadAnyones = (courseId: string, topicId: string | undefined) => read(storageKey(courseId, topicId));

export function loadSaved(owner: string | undefined, courseId: string, topicId: string | undefined): SavedSet | undefined {
  const saved = loadAnyones(courseId, topicId);
  return owner !== undefined && saved?.owner === owner ? saved : undefined;
}

/**
 * Removes the sets and exercise drafts of other students, and those from before they had an owner. Only when a page is loaded, and
 * only what is older than `since`, when `owner` was signed in: a newer one is of a student who signed in later, in another tab.
 */
export function clearOthers(owner: string | undefined, since = Infinity): void {
  if (owner === undefined) return;
  try {
    for (const key of Object.keys(globalThis.localStorage)) {
      const set: Partial<SavedSet> | undefined = key.startsWith(PREFIX) ? (read(key) ?? {}) : undefined;
      if ((set ? set.owner !== owner : isOthersDraft(key, owner)) && (set ? storedTime(set.at) : draftTime(key)) <= since) globalThis.localStorage.removeItem(key);
    }
  } catch {
    // Blocked: nothing is stored.
  }
}

/** Not over the set of another student, who has signed in since this page was loaded. */
export function save(owner: string | undefined, courseId: string, topicId: string | undefined, set: SavedSet): void {
  if (owner === undefined || (loadAnyones(courseId, topicId)?.owner ?? owner) !== owner) return;
  try {
    globalThis.localStorage.setItem(storageKey(courseId, topicId), JSON.stringify({ ...set, owner, at: Date.now() }));
  } catch {
    // Storage full or blocked: the set works, but a reload starts a new one.
  }
}

/** Changes the stored set, unless it left this device meanwhile (a sign-out in another tab). */
export function update(owner: string | undefined, courseId: string, topicId: string | undefined, change: (set: SavedSet) => SavedSet): void {
  const saved = loadSaved(owner, courseId, topicId);
  if (saved) save(owner, courseId, topicId, change(saved));
}

const isGraded = (a: Attempt) => a.status === 'GRADED' || a.status === 'UNDETERMINED';

/** Less than half of the points, as the adaptive module counts it; an unreadable answer has none. */
const isWrong = (a: Attempt) => isGraded(a) && (a.maxScore ? (a.score ?? 0) / a.maxScore < 0.5 : !a.correct);

function withWrong(set: SavedSet, a: Attempt): SavedSet {
  if (!isWrong(a)) return set;
  const last = set.wrong?.[a.exerciseId];
  return { ...set, wrong: { ...set.wrong, [a.exerciseId]: last !== undefined && last > a.submittedAt ? last : a.submittedAt } };
}

/** Takes in a new answer of the student. One that it replaces waits for its grade. */
export function withAnswer(set: SavedSet, a: Attempt): SavedSet {
  const before = set.results[a.exerciseId];
  const waiting = [...(set.waiting ?? []), ...(before && isGrading(before.status) ? [before] : [])];
  return withWrong({ ...set, waiting, results: { ...set.results, [a.exerciseId]: a } }, a);
}

/**
 * Takes in a grade that was asked for. That of an answer that a newer one replaced can only make the exercise wrong. Any other is
 * no news: another tab has taken it in already, and the student has answered again since.
 */
export function withGrade(set: SavedSet, a: Attempt): SavedSet {
  const waiting = set.waiting?.filter((w) => w.attemptId !== a.attemptId) ?? [];
  if (waiting.length < (set.waiting?.length ?? 0)) return withWrong({ ...set, waiting }, a);
  return set.results[a.exerciseId]?.attemptId === a.attemptId ? withWrong({ ...set, results: { ...set.results, [a.exerciseId]: a } }, a) : set;
}

/** Every answer without a grade, a replaced one too: the review counts each. */
export const ungraded = ({ results, waiting = [] }: SavedSet): Attempt[] => [...waiting, ...Object.values(results).filter((a) => isGrading(a.status))].filter((a) => a.attemptId !== '');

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
  // A right answer is not final while an earlier one to the same exercise can still turn out wrong.
  const isOpen = (a: Attempt) => isGrading(a.status) || (!wrong.has(a.exerciseId) && (set.waiting?.some((w) => w.exerciseId === a.exerciseId) ?? false));
  const settled = answers.filter((a) => !isOpen(a));
  const correct = settled.filter((a) => isGraded(a) && a.correct);
  return {
    right: correct.filter((a) => !wrong.has(a.exerciseId)).length,
    graded: settled.filter(isGraded).length,
    grading: answers.length - settled.length,
    notGraded: settled.filter((a) => a.status === 'NOT_GRADED').length,
    wrong,
    retried: correct.some((a) => wrong.has(a.exerciseId)),
  };
}

/**
 * A new set: exercises the student has not attempted first. Those of the `previous` set come last when they were answered, and
 * else after the others of their group, so that a new set does not show the same ones again.
 */
export async function newSet(courseId: string, topicId: string | undefined, previous: SavedSet | undefined, api = practiceApi, limit = AbortSignal.timeout(READ_MS)): Promise<ApiResult<PracticeSet>> {
  const picked = await retryUntil(limit, (init) => api.pick(courseId, topicId, init));
  if (!picked.ok) return picked;
  const { itemIds, unattemptedCount } = picked.body;
  // An attempt reaches the adaptive module some seconds later; this device already knows its own.
  const done = new Set(Object.keys(previous?.results ?? {}));
  const fresh = new Set(itemIds.slice(0, unattemptedCount).filter((id) => !done.has(id)));
  const shown = new Set(previous?.exerciseIds);
  const rank = (id: string) => (done.has(id) ? 4 : (fresh.has(id) ? 0 : 2) + Number(shown.has(id)));
  const read = itemIds.length === 0 ? undefined : await retryUntil(limit, (init) => api.exercises([...itemIds].sort((a, b) => rank(a) - rank(b)), init));
  if (read && !read.ok) return read;
  const exercises = read?.body.items.slice(0, SET_SIZE) ?? [];
  const exerciseIds = exercises.map((e) => e.exerciseId);
  return { ok: true, status: 200, body: { exercises, saved: { exerciseIds, results: {}, repeats: !exerciseIds.some((id) => fresh.has(id)) } } };
}

/** The saved set while an exercise in it is still unanswered or its result not seen, else a new one. One limit for both, so the student waits no longer. */
export async function openSet(courseId: string, topicId: string | undefined, saved: SavedSet | undefined, api = practiceApi): Promise<ApiResult<PracticeSet>> {
  const limit = AbortSignal.timeout(READ_MS);
  if (saved && (saved.unseen || saved.exerciseIds.some((id) => !saved.results[id]))) {
    const read = await retryUntil(limit, (init) => api.exercises(saved.exerciseIds, init));
    if (!read.ok) return read;
    if (read.body.items.some((e) => saved.unseen || !saved.results[e.exerciseId])) return { ok: true, status: 200, body: { exercises: read.body.items, saved } };
  }
  return newSet(courseId, topicId, saved, api, limit);
}
