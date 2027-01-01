import type { ContentComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../../exams/api';
import { call, withRetry } from '../../exercises/api';

type Schemas = ContentComponents['schemas'];
export type Mark = Schemas['Annotation'];
export type Colour = Schemas['AnnotationColour'];
/** In the order of the buttons. */
export const COLOURS = ['important', 'unsure', 'learned'] as const satisfies readonly Colour[];

export const TIMEOUT_MS = 15_000;
const MARKS = '/content/v1/annotations';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** `@qmath/server` has one too, but only for Node. */
export function ulid(now = Date.now()): string {
  let time = '';
  for (let i = 0, t = now; i < 10; i++, t = Math.floor(t / 32)) time = ALPHABET.charAt(t % 32) + time;
  return time + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => ALPHABET.charAt(b & 31)).join('');
}

/** Why a `409` was given (api.md §4.2). */
export const reasonOf = (problem: Problem | undefined) => (problem?.status === 409 ? problem.extra?.['reason'] : undefined);

// `call` reads an empty answer as a broken one.
const fetchEmpty: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  return response.status === 204 ? new Response('null') : response;
};

const send = <T>(owner: string, method: string, to: string, body?: object) => {
  // The first request goes on when the student leaves the page. The browser refuses it when more than 64 KB are under way like that; the next one is a plain one.
  let keepalive = method !== 'GET';
  return withRetry(async (): Promise<ApiResult<T>> => {
    const got = await call<T>(
      to,
      { method, keepalive, headers: { 'x-qmath-page-owner': owner }, signal: AbortSignal.timeout(TIMEOUT_MS), ...(body ? { body: JSON.stringify(body) } : {}) },
      fetchEmpty,
    );
    keepalive = false;
    // `withRetry` takes the code CONFLICT for a request in progress and asks again; here it is the answer.
    if (!got.ok && got.problem.status === 409) delete got.problem.code;
    return got;
  });
};

const turns = new Map<string, Promise<unknown>>();
/** The requests for one mark go one after another (api.md §4.2): an old copy that comes late would undo a newer change. */
export function inTurn<T>(key: string, request: () => Promise<T>): Promise<T> {
  const turn = (turns.get(key) ?? Promise.resolve()).then(request);
  const done = turn.then(
    () => undefined,
    () => undefined,
  );
  turns.set(key, done);
  void done.then(() => void (turns.get(key) === done && turns.delete(key)));
  return turn;
}
export const isBusy = (key: string) => turns.has(key);

/** `owner` is the student that the page was made for, as in `notesApi`. */
export const marksApi = {
  async section(owner: string, bookId: string, sectionId: string): Promise<ApiResult<Mark[]>> {
    const items: Mark[] = [];
    for (let cursor: string | null = ''; cursor !== null; ) {
      const query: string = new URLSearchParams({ bookId, sectionId, limit: '50', ...(cursor ? { cursor } : {}) }).toString();
      const got: ApiResult<Schemas['AnnotationPage']> = await send(owner, 'GET', `${MARKS}?${query}`);
      if (!got.ok) return got;
      items.push(...got.body.items);
      cursor = got.body.nextCursor;
    }
    return { ok: true, status: 200, body: items };
  },
  all: (owner: string, cursor?: string) => send<Schemas['AnnotationPage']>(owner, 'GET', `${MARKS}?limit=50${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`),
  create({ annotationId, kind, bookId, edition, sectionId, startBlock, startOffset, endBlock, endOffset, quote, colour }: Mark, owner: string) {
    const place = { kind, bookId, edition, sectionId };
    return send<Mark>(owner, 'PUT', `${MARKS}/${annotationId}`, kind === 'bookmark' ? place : { ...place, startBlock, startOffset, endBlock, endOffset, quote, colour });
  },
  change: (owner: string, id: string, change: Schemas['AnnotationColourUpdate'] | Schemas['AnnotationCommentUpdate']) => send<Mark>(owner, 'PUT', `${MARKS}/${id}`, change),
  remove: (owner: string, { annotationId, version }: Pick<Mark, 'annotationId' | 'version'>) =>
    send<null>(owner, 'DELETE', `${MARKS}/${annotationId}${version === null ? '' : `?version=${encodeURIComponent(version)}`}`),
  position: (owner: string, bookId: string) => send<Schemas['ReadingPosition']>(owner, 'GET', `/content/v1/reading-positions/${bookId}`),
  savePosition: (owner: string, bookId: string, sectionId: string) => send<Schemas['ReadingPosition']>(owner, 'PUT', `/content/v1/reading-positions/${bookId}`, { sectionId }),
};
