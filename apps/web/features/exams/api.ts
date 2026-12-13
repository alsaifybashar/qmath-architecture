import type { ExamsComponents } from '@qmath/contracts/api';

type Schemas = ExamsComponents['schemas'];
// passRatio arrives with CON-05 (PR #137); shown only when the route sends it.
export type ExamTemplate = Schemas['ExamTemplate'] & { passRatio?: number };
export type ExamQuestion = Schemas['ExamQuestion'];
export type ExamState = Schemas['ExamState'];
export type ExamResult = Schemas['ExamResult'];
export type ExamResultItem = Schemas['ExamResultItem'];
export type ItemStatus = Schemas['ItemStatus'];

export interface Problem {
  status: number;
  code?: string;
  message?: Record<'en' | 'sv', string>;
}

export type ApiResult<T> = { ok: true; status: number; body: T } | { ok: false; problem: Problem };

const BASE = '/api/exams/v1';

/** One same-origin call. Never throws: network failures come back as status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`${BASE}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: { accept: 'application/json', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    });
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      body = undefined;
    }
    if (response.ok) return { ok: true, status: response.status, body: body as T };
    const p = (typeof body === 'object' && body !== null ? body : {}) as Partial<Problem>;
    return { ok: false, problem: { status: response.status, ...(typeof p.code === 'string' ? { code: p.code } : {}), ...(p.message ? { message: p.message } : {}) } };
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

export const examsApi = {
  templates: () => call<{ items: ExamTemplate[] }>('/exam-templates'),
  start: (templateId: string, key: string) =>
    call<Schemas['ExamStarted']>('/exams', { method: 'POST', headers: { 'idempotency-key': key }, body: JSON.stringify({ templateId, mode: 'timed' }) }),
  state: (attemptId: string) => call<ExamState>(`/exams/${encodeURIComponent(attemptId)}`),
  save: (attemptId: string, questionId: string, answer: unknown) =>
    call<undefined>(`/exams/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(questionId)}`, { method: 'PUT', body: JSON.stringify({ answer }) }),
  submit: (attemptId: string, key: string) =>
    call<Schemas['ExamSubmitted']>(`/exams/${encodeURIComponent(attemptId)}/submit`, { method: 'POST', headers: { 'idempotency-key': key } }),
  result: (attemptId: string) => call<ExamResult>(`/exams/${encodeURIComponent(attemptId)}/result`),
};
