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
const init = (owner: string): RequestInit => ({ headers: { 'x-qmath-page-owner': owner }, signal: AbortSignal.timeout(TIMEOUT_MS) });
const put = (owner: string, to: string, body: object) =>
  withRetry(async (): Promise<ApiResult<Note>> => {
    const got = await call<Note>(to, { ...init(owner), method: 'PUT', body: JSON.stringify(body) });
    // `withRetry` takes the code CONFLICT for a request in progress and asks again; here it is the answer.
    return !got.ok && got.problem.status === 409 ? { ok: false, problem: { status: 409 } } : got;
  });

/** `owner` is the student that the page was made for: the server refuses the request when another one has signed in since, in another tab. */
export const notesApi = {
  get: (owner: string, lessonId: string) => withRetry(() => call<Note>(path(lessonId), init(owner))),
  save: (owner: string, lessonId: string, text: string, version: string | null) => put(owner, path(lessonId), { text, version }),
  bookmark: (owner: string, lessonId: string, bookmarked: boolean) => put(owner, `${path(lessonId)}/bookmark`, { bookmarked }),
  list: (owner: string, cursor?: string) =>
    withRetry(() => call<Schemas['LessonNotePage']>(`/content/v1/notes${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`, init(owner))),
};
