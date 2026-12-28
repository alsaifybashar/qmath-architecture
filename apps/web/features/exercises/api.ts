import type { ContentComponents, ExamsComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../exams/api';
import { POLL_LIMIT_MS, pollDelay } from '../exams/clock';

type Exams = ExamsComponents['schemas'];
export type Exercise = ContentComponents['schemas']['Exercise'];
export type Attempt = Exams['Attempt'];
export type AttemptStatus = Exams['AttemptStatus'];
/** What the page shows for an attempt: the polled `Attempt`, or what the submit returned. */
export type Shown = Omit<Attempt, 'attemptId' | 'exerciseId' | 'submittedAt'> & { attemptId?: string };

/** One same-origin call under /api. Never throws: network failures and an unreadable 2xx body come back as status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`/api${path}`, {
      ...init,
      credentials: 'same-origin',
      // The page locale picks the language of stems, feedback and solutions (api.md §2.2).
      headers: { accept: 'application/json', 'accept-language': globalThis.document?.documentElement.lang || 'en', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    });
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      body = undefined;
    }
    if (response.ok) return body === undefined ? { ok: false, problem: { status: 0 } } : { ok: true, status: response.status, body: body as T };
    const p = (typeof body === 'object' && body !== null ? body : {}) as { code?: unknown; message?: Record<'en' | 'sv', string>; extra?: Record<string, unknown> };
    return { ok: false, problem: { status: response.status, ...(typeof p.code === 'string' ? { code: p.code } : {}), ...(p.message ? { message: p.message } : {}), ...(p.extra ? { extra: p.extra } : {}) } };
  } catch {
    return { ok: false, problem: { status: 0 } };
  }
}

export const exercisesApi = {
  list: (lessonId: string) => call<ContentComponents['schemas']['ExerciseList']>(`/content/v1/lessons/${encodeURIComponent(lessonId)}/exercises`),
  submit: (exerciseId: string, answer: unknown, key: string, draw?: string, used?: { durationSec?: number; hintsUsed?: number }) =>
    call<Exams['AttemptGraded'] | Exams['AttemptPending']>(`/exams/v1/exercises/${encodeURIComponent(exerciseId)}/attempts`, {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ answer, draw, ...used }),
    }),
  // The limit keeps a request that never answers from ending the polling without a word.
  attempt: (attemptId: string) => call<Attempt>(`/exams/v1/exercise-attempts/${encodeURIComponent(attemptId)}`, { signal: AbortSignal.timeout(10_000) }),
  latest: (lessonId: string, cursor?: string) =>
    call<Exams['AttemptPage']>(
      `/exams/v1/lessons/${encodeURIComponent(lessonId)}/exercise-attempts/latest?limit=50${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
    ),
};

export const isGrading = (status: AttemptStatus) => status === 'GRADING_AI' || status === 'GRADING_DEFERRED';

// The content list stops at 200 exercises a lesson, 4 pages of 50; the bound only stops a list that never ends.
const LATEST_PAGES = 4;

/**
 * The student's latest attempt at each exercise of the lesson, by exerciseId, following `nextCursor` to the end. Any
 * failure means no earlier result (CLAUDE.md §2.10): no retry and no notice, only the pages read before it are kept.
 */
export async function latestAttempts(lessonId: string, get = exercisesApi.latest): Promise<Map<string, Attempt>> {
  const found = new Map<string, Attempt>();
  let cursor: string | null | undefined;
  for (let page = 0; page < LATEST_PAGES && cursor !== null; page++) {
    const got = await get(lessonId, cursor);
    if (!got.ok) break;
    for (const a of got.body.items) found.set(a.exerciseId, a);
    cursor = got.body.nextCursor ?? null;
  }
  return found;
}

/**
 * How an exercise resumes after a reload: its latest attempt shown as it was, and `poll` while it is still being
 * graded. An attempt older than the poll window may never finish (a dead-lettered deferred check), so it offers
 * Refresh (`stillGrading`) instead. Nothing once the student has checked an answer on this page, as that newer attempt wins.
 */
export function resume(
  latest: Attempt | undefined,
  answered: boolean,
  now: number = Date.now(),
): { shown: Shown; poll: string | undefined; stillGrading: boolean } | undefined {
  if (latest === undefined || answered) return undefined;
  const grading = isGrading(latest.status);
  const fresh = now - Date.parse(latest.submittedAt) < POLL_LIMIT_MS;
  return { shown: latest, poll: grading && fresh ? latest.attemptId : undefined, stillGrading: grading && !fresh };
}

/** `200` is graded in process (an unreadable answer too, as 0 points); `202` names the attempt to poll. Both carry the solution (ADR-0047). */
export function shownOf(submitted: { status: number; body: Exams['AttemptGraded'] | Exams['AttemptPending'] }): Shown {
  return submitted.status === 202 ? (submitted.body as Exams['AttemptPending']) : { status: 'GRADED', ...(submitted.body as Exams['AttemptGraded']) };
}

/** Whether the solution comes with the result: a second try has nothing to find after a right answer, without a grade or with two choices. */
export function opensAtOnce(exercise: Pick<Exercise, 'type' | 'options'>, shown: Shown | undefined): boolean {
  if (shown === undefined) return false;
  return shown.correct === true || shown.status === 'NOT_GRADED' || exercise.type === 'tf' || (exercise.type === 'mc' && exercise.options?.length === 2);
}

/** The question of an exercise with random numbers, with the numbers of one draw. */
export interface Drawn {
  draw: string;
  stem: string;
}

/** The question of an attempt with random numbers. One from when the question had none has no text of its own. */
export const drawnOf = (a: { draw?: string; stem?: string } | undefined): Drawn | undefined =>
  a?.draw === undefined || a.stem === undefined ? undefined : { draw: a.draw, stem: a.stem };

/**
 * The question changed after the page showed it, so the answer was not graded: the one to show now, without a `draw` when it has no
 * random numbers any more. `'ask'` when it has got random numbers, which the refusal does not hold.
 */
export function changedQuestion(p: Problem): { draw?: string; stem: string } | 'ask' | undefined {
  const { draw, stem, errors } = p.extra ?? {};
  if (p.code === 'CONFLICT' && typeof stem === 'string') return { stem, ...(typeof draw === 'string' ? { draw } : {}) };
  return p.status === 400 && Array.isArray(errors) && errors.some((e: { path?: unknown }) => e.path === 'draw') ? 'ask' : undefined;
}

const RETRIES = 2;
// A network error, a 5xx other than maintenance, or a duplicate still in progress (409 CONFLICT) may pass on its own.
const transient = (p: Problem) => ((p.status === 0 || p.status >= 500) && p.code !== 'MAINTENANCE') || (p.code === 'CONFLICT' && changedQuestion(p) === undefined);

/**
 * Sends `request` again after a transient failure, waiting 2 then 4 s (README §9: the exercise checker retries with
 * backoff). A submit passes the same Idempotency-Key each time, so a retry after a lost response replays it.
 */
export async function withRetry<T>(request: () => Promise<ApiResult<T>>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<ApiResult<T>> {
  for (let n = 0; ; n++) {
    const result = await request();
    if (result.ok || n === RETRIES || !transient(result.problem)) return result;
    await wait(pollDelay(n));
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Polls an attempt while it is being graded: 2, 4, 8 s, then up to 30 s apart, for 5 minutes (api.md §2.8). Network
 * errors and 5xx keep polling; a finished attempt or a definite refusal (4xx) ends it. Undefined when it is still
 * grading at the limit, or when `signal` aborts.
 */
export async function pollUntilGraded(
  attemptId: string,
  signal: AbortSignal,
  get: (attemptId: string) => Promise<ApiResult<Attempt>> = exercisesApi.attempt,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = sleep,
  now: () => number = Date.now,
): Promise<ApiResult<Attempt> | undefined> {
  const started = now();
  for (let n = 0; now() - started + pollDelay(n) <= POLL_LIMIT_MS; n++) {
    await wait(pollDelay(n), signal);
    if (signal.aborted) return undefined;
    const polled = await get(attemptId);
    if (signal.aborted) return undefined;
    if (polled.ok ? !isGrading(polled.body.status) : polled.problem.status > 0 && polled.problem.status < 500) return polled;
  }
  return undefined;
}

const polls = new Map<string, { result: Promise<ApiResult<Attempt> | undefined>; stop: AbortController; asking: number }>();

/**
 * `pollUntilGraded`, once for each attempt however many parts of the page ask: an exercise and the summary of its set wait for
 * the same grade. It stops when `signal` has aborted for each of them; one that aborted ignores what comes.
 */
export function pollAttempt(attemptId: string, signal: AbortSignal): Promise<ApiResult<Attempt> | undefined> {
  let poll = polls.get(attemptId);
  if (!poll) {
    const stop = new AbortController();
    const started = { result: pollUntilGraded(attemptId, stop.signal), stop, asking: 0 };
    const forget = () => void (polls.get(attemptId) === started && polls.delete(attemptId));
    stop.signal.addEventListener('abort', forget);
    void started.result.then(forget);
    polls.set(attemptId, (poll = started));
  }
  const { stop, result } = poll;
  const asked = poll;
  asked.asking++;
  signal.addEventListener('abort', () => void (--asked.asking === 0 && stop.abort()), { once: true });
  return result;
}
