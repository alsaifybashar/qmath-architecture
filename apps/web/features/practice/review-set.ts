import type { ProfileComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../exams/api';
import { call, withRetry, type Exercise } from '../exercises/api';
import { openReviews, type Dashboard, type Review } from '../dashboard/api';
import { SET_SIZE, clearOthers, loadAnyones, loadSaved, practiceApi, save, summarise, update, type SavedSet } from './practice-set';

/** Also the key of the saved set: no course has this ID. */
export const REVIEW = 'review';
export const reviewHref = (locale: string) => `/${locale}/practice/${REVIEW}`;

export interface SavedReview extends SavedSet {
  /** The day it was made. */
  date: string;
  /** The due topics of its exercises, longest due first, each with only its exercises in the set. */
  due: Review[];
  /** Topics reviewed in earlier sets of the same day. */
  done: string[];
  /** The student pressed "Start the review": a finished set then makes way for a new one, while a reload keeps it. */
  asked?: boolean;
}

export interface ReviewSet {
  exercises: Exercise[];
  saved: SavedReview;
}

type Me = ProfileComponents['schemas']['Profile'];

const READ_MS = 10_000;
const ME_MS = 2_500;

export const reviewApi = {
  dashboard: (init: RequestInit) => call<Pick<Dashboard, 'reviewToday'>>('/adaptive/v1/dashboard', init),
  exercises: practiceApi.exercises,
};

/** The day by which the adaptive module counts reviews (engine/review.ts), wherever the device is. */
export const stockholmDate = (at: number | string = Date.now()): string => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

function ofToday(saved: SavedSet | undefined): SavedReview | undefined {
  const review = saved as Partial<SavedReview> | undefined;
  return review?.date === stockholmDate() && Array.isArray(review.due) && Array.isArray(review.done) ? (review as SavedReview) : undefined;
}

/** `withRetry`, but without a wait once `signal` has aborted. */
const retryUntil = <T>(signal: AbortSignal, request: (init: RequestInit) => Promise<ApiResult<T>>) =>
  withRetry(
    () => request({ signal }),
    (ms) =>
      new Promise((resolve) => {
        if (signal.aborted) return resolve();
        setTimeout(resolve, ms);
        signal.addEventListener('abort', () => resolve(), { once: true });
      }),
  );

/** Of a set from an earlier day only the exercises stay, to choose others next: no result, feedback or solution. */
function forgetEarlier(): void {
  const saved = loadAnyones(REVIEW, undefined);
  if (saved && !ofToday(saved)) save(saved.owner, REVIEW, undefined, { exerciseIds: saved.exerciseIds, results: {}, repeats: false });
}

/** Topics that `review` has an answer for today. One that was not graded reaches no other module, so its topic stays due. */
export function reviewedIn(review: SavedReview | undefined): string[] {
  if (!review) return [];
  const answered = (id: string) => review.results[id] !== undefined && review.results[id].status !== 'NOT_GRADED';
  return [...review.done, ...review.due.filter((t) => t.exerciseIds.some(answered)).map((t) => t.topicId)];
}

/**
 * The topics the student reviewed today on this device, for the dashboard: an answer reaches the adaptive module some seconds
 * later. It asks who is signed in only when a review of today is stored, and gives none when it cannot tell.
 */
export async function reviewedToday(me = () => call<Me>('/profile/v1/me', { signal: AbortSignal.timeout(ME_MS) })): Promise<string[]> {
  forgetEarlier();
  if (!ofToday(loadAnyones(REVIEW, undefined))) return [];
  const who = await me();
  if (!who.ok) return [];
  clearOthers(who.body.userId);
  return reviewedIn(ofToday(loadSaved(who.body.userId, REVIEW, undefined)));
}

export const startReview = () => update(loadAnyones(REVIEW, undefined)?.owner, REVIEW, undefined, (set) => ({ ...set, asked: true }) as SavedReview);

const shuffled = <T>(items: readonly T[]): T[] => items.map((item) => ({ item, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ item }) => item);

/** One exercise for each topic, and a second one while there are too few topics to fill the set. One that two topics share counts for both. */
function choose(topics: readonly Review[], open: readonly string[], previous: ReadonlySet<string>): string[] {
  const pool = shuffled(open).sort((a, b) => Number(previous.has(a)) - Number(previous.has(b)));
  const chosen: string[] = [];
  for (const wanted of topics.length < SET_SIZE ? [1, 2] : [1]) {
    for (const { exerciseIds } of topics) {
      if (chosen.length === SET_SIZE || chosen.filter((id) => exerciseIds.includes(id)).length >= wanted) continue;
      const next = pool.find((id) => exerciseIds.includes(id) && !chosen.includes(id));
      if (next !== undefined) chosen.push(next);
    }
  }
  return shuffled(chosen);
}

/** A new set on the topics that are due, without those already reviewed today. Empty when none has an exercise that opens. */
export async function newReview(previous: SavedSet | undefined, api = reviewApi): Promise<ApiResult<ReviewSet>> {
  const read = await retryUntil(AbortSignal.timeout(READ_MS), api.dashboard);
  if (!read.ok) return read;
  const done = reviewedIn(ofToday(previous));
  const due = (read.body.reviewToday ?? []).filter((t) => !done.includes(t.topicId));
  const open = new Map<string, Exercise>();
  let topics: Review[] = [];
  let problem: Problem | undefined;
  const readBatch = async (ids: readonly string[], signal: AbortSignal) => {
    const batch = await retryUntil(signal, (init) => api.exercises(ids, init));
    if (batch.ok) for (const e of batch.body.items) open.set(e.exerciseId, e);
    else problem = batch.problem;
    return batch;
  };
  await openReviews(due, (found) => (topics = found), readBatch, undefined, SET_SIZE);
  if (topics.length === 0 && problem) return { ok: false, problem };
  const exerciseIds = choose(topics, [...open.keys()], new Set(previous?.exerciseIds));
  const inSet = due.map((t) => ({ ...t, exerciseIds: exerciseIds.filter((id) => t.exerciseIds.includes(id)) })).filter((t) => t.exerciseIds.length > 0);
  return {
    ok: true,
    status: 200,
    body: { exercises: exerciseIds.flatMap((id) => open.get(id) ?? []), saved: { exerciseIds, results: {}, repeats: false, date: stockholmDate(), due: inSet, done } },
  };
}

/** Today's set, also when it is finished; else, or when `fresh`, a new one, which is kept on this device unless it is empty. */
export async function openReview(owner: string | undefined, fresh: boolean, api = reviewApi): Promise<ApiResult<ReviewSet>> {
  clearOthers(owner);
  forgetEarlier();
  const previous = loadSaved(owner, REVIEW, undefined);
  const saved = fresh ? undefined : ofToday(previous);
  if (saved) {
    const read = await retryUntil(AbortSignal.timeout(READ_MS), (init) => api.exercises(saved.exerciseIds, init));
    if (!read.ok) return read;
    const exercises = read.body.items;
    const finished = summarise(exercises.map((e) => e.exerciseId), saved) !== undefined;
    if (exercises.length > 0 && !(finished && saved.asked)) {
      update(owner, REVIEW, undefined, (set) => ({ ...set, asked: false }) as SavedReview);
      return { ok: true, status: 200, body: { exercises, saved } };
    }
  }
  const made = await newReview(previous, api);
  if (made.ok && made.body.exercises.length > 0) save(owner, REVIEW, undefined, made.body.saved);
  return made;
}
