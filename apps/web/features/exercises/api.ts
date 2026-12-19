import type { ContentComponents, ExamsComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../exams/api';
import { POLL_LIMIT_MS, pollDelay } from '../exams/clock';

type Exams = ExamsComponents['schemas'];
export type Exercise = ContentComponents['schemas']['Exercise'];
export type Attempt = Exams['Attempt'];
export type AttemptStatus = Exams['AttemptStatus'];
/** What the page shows for an attempt: the polled `Attempt`, or what the submit returned. */
export type Shown = Omit<Attempt, 'attemptId' | 'exerciseId' | 'submittedAt'> & { attemptId?: string };

/** One same-origin call under /api. Never throws: network failures come back as status 0. */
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
    if (response.ok) return { ok: true, status: response.status, body: body as T };
    const p = (typeof body === 'object' && body !== null ? body : {}) as { code?: unknown; message?: Record<'en' | 'sv', string> };
    return { ok: false, problem: { status: response.status, ...(typeof p.code === 'string' ? { code: p.code } : {}), ...(p.message ? { message: p.message } : {}) } };
  } catch {
    return { ok: false, problem: { status: 0 } };
  }
}

export const exercisesApi = {
  list: (lessonId: string) => call<ContentComponents['schemas']['ExerciseList']>(`/content/v1/lessons/${encodeURIComponent(lessonId)}/exercises`),
  submit: (exerciseId: string, answer: unknown, key: string) =>
    call<Exams['AttemptGraded'] | Exams['AttemptPending']>(`/exams/v1/exercises/${encodeURIComponent(exerciseId)}/attempts`, {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ answer }),
    }),
  attempt: (attemptId: string) => call<Attempt>(`/exams/v1/exercise-attempts/${encodeURIComponent(attemptId)}`),
};

export const isGrading = (status: AttemptStatus) => status === 'GRADING_AI' || status === 'GRADING_DEFERRED';

/** `200` is graded in process (an unreadable answer too, as 0 points); `202` names the attempt to poll. Both carry the solution (ADR-0047). */
export function shownOf(submitted: { status: number; body: Exams['AttemptGraded'] | Exams['AttemptPending'] }): Shown {
  return submitted.status === 202 ? (submitted.body as Exams['AttemptPending']) : { status: 'GRADED', ...(submitted.body as Exams['AttemptGraded']) };
}

const RETRIES = 2;
// A network error, a 5xx other than maintenance, or a duplicate still in progress (409 CONFLICT) may pass on its own.
const transient = (p: Problem) => ((p.status === 0 || p.status >= 500) && p.code !== 'MAINTENANCE') || p.code === 'CONFLICT';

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
export async function pollAttempt(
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
