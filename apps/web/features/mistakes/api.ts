import type { ExamsComponents } from '@qmath/contracts/api';
import type { Problem } from '../exams/api';
import { call, type Exercise } from '../exercises/api';
import { READ_MS, practiceApi, retryUntil } from '../practice/practice-set';

type Page = ExamsComponents['schemas']['MistakePage'];
export type Mistake = Page['items'][number];

export interface Entry {
  mistake: Mistake;
  exercise: Exercise;
}

export interface Read {
  entries: Entry[];
  /** Where to go on; null at the end of the list. */
  next: string | null | undefined;
  /** Why the reading stopped before that. `next` is then the page that failed. */
  problem?: Problem;
  /** With a `problem`, the topics of the mistakes whose exercises did not load. */
  topicIds?: string[];
}

export const mistakesHref = (locale: string) => `/${locale}/mistakes`;

export const mistakesApi = {
  page: (cursor: string | undefined, init: RequestInit) => call<Page>(`/exams/v1/mistakes${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`, init),
  exercises: practiceApi.exercises,
};

/** Pages in a row without an exercise to show, before the student is asked whether to go on. */
const EMPTY_PAGES = 5;

/** The next mistakes with an exercise that content still serves: only content knows that a whole lesson is offline. */
export async function readMistakes(from: string | null | undefined, api = mistakesApi): Promise<Read> {
  let next = from;
  for (let n = 0; n < EMPTY_PAGES && next !== null; n++) {
    const cursor = next;
    const limit = AbortSignal.timeout(READ_MS);
    const page = await retryUntil(limit, (init) => api.page(cursor, init));
    if (!page.ok) return { entries: [], next, problem: page.problem };
    const { items } = page.body;
    if (items.length > 0) {
      const found = await retryUntil(limit, (init) => api.exercises(items.map((i) => i.exerciseId), init));
      if (!found.ok) return { entries: [], next, problem: found.problem, topicIds: items.flatMap((i) => i.topicIds.slice(0, 1)) };
      const exercises = new Map(found.body.items.map((e) => [e.exerciseId, e]));
      const entries = items.flatMap((mistake) => {
        const exercise = exercises.get(mistake.exerciseId);
        return exercise ? [{ mistake, exercise }] : [];
      });
      if (entries.length > 0) return { entries, next: page.body.nextCursor ?? null };
    }
    next = page.body.nextCursor ?? null;
  }
  return { entries: [], next };
}

/** By the first topic of each exercise, the topic with the newest mistake first. Older mistakes only add to the end. */
export function byTopic(entries: readonly Entry[]): [topicId: string, entries: Entry[]][] {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const topicId = entry.mistake.topicIds[0] ?? '';
    groups.set(topicId, [...(groups.get(topicId) ?? []), entry]);
  }
  return [...groups];
}
