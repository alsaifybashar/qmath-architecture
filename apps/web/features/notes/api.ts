import type { ContentComponents } from '@qmath/contracts/api';
import type { ApiResult } from '../exams/api';
import { call, withRetry } from '../exercises/api';

type Schemas = ContentComponents['schemas'];
export type Note = Schemas['LessonNote'];
export type ListedNote = Schemas['LessonNoteListItem'];

/** As the server and the database count: characters, not UTF-16 units. */
export const MAX_NOTE_CHARS = 4000;

const TIMEOUT_MS = 15_000;
const path = (lessonId: string) => `/content/v1/notes/lessons/${encodeURIComponent(lessonId)}`;
const put = (to: string, body: object) =>
  withRetry(async (): Promise<ApiResult<Note>> => {
    const got = await call<Note>(to, { method: 'PUT', body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    // `withRetry` takes the code CONFLICT for a request in progress and asks again; here it is the answer.
    return !got.ok && got.problem.status === 409 ? { ok: false, problem: { status: 409 } } : got;
  });

export const notesApi = {
  get: (lessonId: string) => withRetry(() => call<Note>(path(lessonId), { signal: AbortSignal.timeout(TIMEOUT_MS) })),
  save: (lessonId: string, text: string, version: string | null) => put(path(lessonId), { text, version }),
  bookmark: (lessonId: string, bookmarked: boolean) => put(`${path(lessonId)}/bookmark`, { bookmarked }),
  list: (cursor?: string) =>
    withRetry(() => call<Schemas['LessonNotePage']>(`/content/v1/notes${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })),
};
