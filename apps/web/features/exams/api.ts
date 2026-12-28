import type { ExamsComponents } from '@qmath/contracts/api';

type Schemas = ExamsComponents['schemas'];
// passRatio arrives with CON-05 (PR #137); shown only when the route sends it.
export type ExamTemplate = Schemas['ExamTemplate'] & { passRatio?: number };
export type ExamQuestion = Schemas['ExamQuestion'];
export type ExamState = Schemas['ExamState'];
export type ExamPage = Schemas['ExamPage'];
export type ExamResult = Schemas['ExamResult'];
export type ExamResultItem = Schemas['ExamResultItem'];
export type ExamReview = Schemas['ExamReview'];
export type ExamReviewItem = Schemas['ExamReviewItem'];
export type ItemStatus = Schemas['ItemStatus'];

export interface Problem {
  status: number;
  code?: string;
  message?: Record<'en' | 'sv', string>;
  extra?: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; status: number; body: T } | { ok: false; problem: Problem };

const BASE = '/api/exams/v1';
export const SAVE_TIMEOUT_MS = 10_000;

/** One same-origin call. Never throws: network failures and an unreadable 2xx body other than a 204 come back as status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`${BASE}${path}`, {
      ...init,
      credentials: 'same-origin',
      // The page locale, not the browser default, picks the language of titles, stems and feedback (api.md §2.2).
      headers: { accept: 'application/json', 'accept-language': globalThis.document?.documentElement.lang || 'en', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    });
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      body = undefined;
    }
    if (response.ok) return body === undefined && response.status !== 204 ? { ok: false, problem: { status: 0 } } : { ok: true, status: response.status, body: body as T };
    const p = (typeof body === 'object' && body !== null ? body : {}) as Partial<Problem>;
    return { ok: false, problem: { status: response.status, ...(typeof p.code === 'string' ? { code: p.code } : {}), ...(p.message ? { message: p.message } : {}), ...(p.extra ? { extra: p.extra } : {}) } };
  } catch {
    return { ok: false, problem: { status: 0 } };
  }
}

/**
 * An Idempotency-Key that survives a reload, so a retried start or submit replays the first request (api.md §2.5).
 * Kept in sessionStorage under `scope`; `crypto.randomUUID` is a UUID, which the server accepts.
 */
export function idempotencyKey(scope: string, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.sessionStorage): string {
  const name = `qm:idem:${scope}`;
  const existing = storage?.getItem(name);
  if (existing) return existing;
  const key = crypto.randomUUID();
  storage?.setItem(name, key);
  return key;
}

/** Drops the key after a definite refusal (4xx), so a later retry is a new request rather than a replay of the refusal. */
export function forgetKeyOn(scope: string, problem: Problem, storage: Pick<Storage, 'removeItem'> | undefined = globalThis.sessionStorage): void {
  if (problem.status >= 400 && problem.status < 500) storage?.removeItem(`qm:idem:${scope}`);
}

/** Tells the attempt page that the weak topics were not read. Blocked storage must never stop the student from reaching the running exam. */
export function rememberNormalDraw(attemptId: string, storage: Pick<Storage, 'setItem'> | undefined = globalThis.sessionStorage): void {
  try {
    storage?.setItem(`qm:practice-normal:${attemptId}`, '1');
  } catch {
    /* no notice */
  }
}

export const examsApi = {
  templates: () => call<{ items: ExamTemplate[] }>('/exam-templates'),
  /** `adaptive` is practice on the weak topics. */
  start: (templateId: string, key: string, mode: 'timed' | 'adaptive' = 'timed') =>
    call<Schemas['ExamStarted']>('/exams', { method: 'POST', headers: { 'idempotency-key': key }, body: JSON.stringify({ templateId, mode }) }),
  attempts: (cursor?: string) => call<ExamPage>(`/exams?limit=5${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  state: (attemptId: string) => call<ExamState>(`/exams/${encodeURIComponent(attemptId)}`),
  save: (attemptId: string, questionId: string, answer: unknown, typedAgoMs: number) =>
    call<undefined>(`/exams/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(questionId)}`, { method: 'PUT', body: JSON.stringify({ answer, typedAgoMs }), signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) }),
  submit: (attemptId: string, key: string) =>
    call<Schemas['ExamSubmitted']>(`/exams/${encodeURIComponent(attemptId)}/submit`, { method: 'POST', headers: { 'idempotency-key': key } }),
  result: (attemptId: string) => call<ExamResult>(`/exams/${encodeURIComponent(attemptId)}/result`),
  review: (attemptId: string) => call<ExamReview>(`/exams/${encodeURIComponent(attemptId)}/review`),
};
