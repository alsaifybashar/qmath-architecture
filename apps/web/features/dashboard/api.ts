import type { AdaptiveComponents } from '@qmath/contracts/api';
import { findLesson, isOutline, loadBundle, outlinePath, practiceHref, type Catalog, type Loaded } from '../lessons/bundles';
import type { Locale } from '../../i18n/config';
import { call as callApi, type Exercise } from '../exercises/api';

type Schemas = AdaptiveComponents['schemas'];
export type Dashboard = Schemas['Dashboard'];
export type Recommendation = Schemas['Recommendation'];

export type Review = Schemas['ReviewTopic'];

export type Topics = ReadonlyMap<string, Omit<NonNullable<Catalog['courses'][number]['topics']>[number], 'topicId'> & { courseId: string }>;

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number };

/** One same-origin call to the adaptive module. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`/api/adaptive/v1${path}`, {
      ...init,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'application/json', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, body: (await response.json().catch(() => undefined)) as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

export const dashboardApi = {
  dashboard: () => call<Dashboard>('/dashboard'),
  mastery: () => call<Schemas['MasteryList']>('/mastery'),
  recommendations: () => call<{ items: Recommendation[] }>('/recommendations'),
  dismiss: (recommendationId: string, snoozeDays?: number) =>
    call<undefined>(`/recommendations/${encodeURIComponent(recommendationId)}/dismiss`, { method: 'POST', body: JSON.stringify(snoozeDays === undefined ? {} : { snoozeDays }) }),
};

const SHOWN_REVIEWS = 3;
/** 5 topics of at most 10 exercises: content answers for 50 at a time. */
const REVIEW_BATCH = 5;
const REVIEWS_MS = 5_000;
/** Two calls of up to 1 s after each other, the list and then content. The "study next" card offers nothing to press until the check ends. */
const NEXT_MS = 2_500;

export const readExercises = (ids: readonly string[], signal: AbortSignal) =>
  callApi<{ items: Pick<Exercise, 'exerciseId'>[] }>(`/content/v1/exercises?ids=${ids.map(encodeURIComponent).join(',')}`, { signal });

/**
 * Shows the first due topics with an exercise the student can open, as they are found. Only content knows that (ADR-0055):
 * an exercise goes offline with its lesson, and may not exist in the student's language. When content is down there is
 * nothing to practise either. One time limit covers all the calls. Stops at `wanted` topics.
 */
export async function openReviews(due: readonly Review[], show: (found: Review[]) => void, read = readExercises, signal = AbortSignal.timeout(REVIEWS_MS), wanted = SHOWN_REVIEWS): Promise<void> {
  const found: Review[] = [];
  for (let i = 0; i < due.length && found.length < wanted; i += REVIEW_BATCH) {
    const batch = due.slice(i, i + REVIEW_BATCH);
    const exercises = await read(batch.flatMap((t) => t.exerciseIds), signal);
    if (!exercises.ok) return;
    const open = new Set(exercises.body.items.map((e) => e.exerciseId));
    found.push(...batch.filter((t) => t.exerciseIds.some((id) => open.has(id))));
    show(found.slice(0, wanted));
  }
}

const content = {
  exercises: readExercises,
  outline: (locale: Locale, courseId: string, signal: AbortSignal) => loadBundle(outlinePath(locale, courseId), isOutline, (path, init) => fetch(path, { ...init, signal })),
};

type Loading = Promise<Loaded<Catalog>>;
type Listed = ApiResult<{ items: Recommendation[] }>;

const itemsOf = (list: Listed | undefined) => (list?.ok && Array.isArray(list.body?.items) ? list.body.items : []);

/** Undefined when `signal` aborts first. */
const inTime = <T>(result: Promise<T>, signal: AbortSignal) =>
  Promise.race([result, new Promise<undefined>((resolve) => (signal.aborted ? resolve(undefined) : signal.addEventListener('abort', () => resolve(undefined), { once: true })))]);

/** The exercises among `ids` that the student can open; undefined when content did not say. */
async function servedOf(ids: readonly string[], signal: AbortSignal, read: typeof readExercises): Promise<Set<string> | undefined> {
  const got = await read(ids, signal);
  return got.ok && Array.isArray(got.body?.items) ? new Set(got.body.items.map((e) => e.exerciseId)) : undefined;
}

/**
 * Whether practice on the topic of a recommended exercise has something for this student. The catalogue lists every course with a
 * lesson in this language, and counts only free exercises, so content is asked only where it counts none. It is also asked about
 * an earlier topic, which goes before a weaker one: with only repeats left to open, mastery does not change and the card would stay
 * on it (ADR-0055). True when it cannot tell.
 */
async function practiceCheck(items: readonly Recommendation[], catalog: Loading, signal: AbortSignal, read: typeof readExercises): Promise<(r: Recommendation) => boolean> {
  const loaded = await inTime(catalog, signal);
  if (loaded?.state !== 'ok') return () => true;
  const { data } = loaded;
  const topics = topicsById(data);
  const listed = (r: Recommendation) => data.courses.some((c) => c.courseId === r.courseId);
  const unsure = (r: Recommendation) => r.reasonCode === 'EARLIER_TOPIC' || r.reasonCode === 'LESSON_FIRST' || (r.topicId !== undefined && topics.get(r.topicId)?.hasExercises === false);
  const ids = items.filter((r) => listed(r) && unsure(r)).map((r) => r.id);
  const served = ids.length === 0 ? undefined : await servedOf(ids, signal, read);
  return (r) => listed(r) && (!unsure(r) || served === undefined || served.has(r.id));
}

/**
 * The first recommendation that opens in the student's language, which adaptive does not know: a lesson is in the static outline of
 * its course, and an exercise opens practice on its topic. One that could not be checked in time counts as open, so a failure hides
 * nothing.
 */
export async function firstOpen(items: readonly Recommendation[], locale: Locale, catalog: Loading, signal = AbortSignal.timeout(NEXT_MS), read = content): Promise<Recommendation | undefined> {
  const exercises = items.filter((r) => r.type === 'exercise');
  const courseIds = new Set(items.flatMap((r) => (r.type === 'lesson' && r.courseId ? [r.courseId] : [])));
  const [practice, outlines] = await Promise.all([
    exercises.length === 0 ? undefined : practiceCheck(exercises, catalog, signal, read.exercises),
    Promise.all([...courseIds].map(async (id) => [id, await read.outline(locale, id, signal)] as const)).then((loaded) => new Map(loaded)),
  ]);
  return items.find((r) => {
    if (r.type === 'exercise') return practice?.(r);
    const course = r.type === 'lesson' && r.courseId ? outlines.get(r.courseId) : undefined;
    if (course?.state === 'ok') return findLesson(course.data, r.id) !== undefined;
    return !(course?.state === 'error' && course.missing);
  });
}

/**
 * `top` if it opens, else the best other recommendation in `list` that does; null when none does. All are checked at the same time,
 * within one time limit.
 */
export async function openNext(top: Recommendation, locale: Locale, catalog: Loading, list: Promise<Listed>, read = content): Promise<Recommendation | null> {
  const signal = AbortSignal.timeout(NEXT_MS);
  const other = inTime(list, signal).then((listed) =>
    firstOpen(itemsOf(listed).filter((r) => r.recommendationId !== top.recommendationId), locale, catalog, signal, read),
  );
  return (await firstOpen([top], locale, catalog, signal, read)) ?? (await other) ?? null;
}

/** The topics where a recommendation in `list` names an exercise that the student can open. */
export async function openTopics(list: Promise<Listed>, read = readExercises): Promise<string[]> {
  const named = itemsOf(await list).filter((r) => r.type === 'exercise');
  const served = named.length === 0 ? undefined : await servedOf(named.map((r) => r.id), AbortSignal.timeout(REVIEWS_MS), read);
  return named.flatMap((r) => (r.topicId !== undefined && served?.has(r.id) ? [r.topicId] : []));
}

/** Where a "study next" item leads. An exercise has no page of its own, so it opens practice on its topic; without a course, the course list. */
export function studyHref(locale: string, { type, id, courseId, topicId }: Pick<Recommendation, 'type' | 'id' | 'courseId' | 'topicId'>): string {
  if (type === 'exam') return `/${locale}/exams`;
  if (!courseId) return `/${locale}/courses`;
  if (type === 'exercise') return practiceHref(locale, courseId, topicId);
  const course = `/${locale}/courses/${encodeURIComponent(courseId)}`;
  return type === 'lesson' ? `${course}/lessons/${encodeURIComponent(id)}` : course;
}

/**
 * Topics by ID, over all courses. A topic can be missing: only those of a published item are listed. A malformed
 * one is skipped, so a bad catalogue never takes the dashboard down.
 */
export function topicsById(catalog: Pick<Catalog, 'courses'>): Topics {
  const topics = catalog.courses.flatMap((c) => (Array.isArray(c.topics) ? c.topics.map((t) => ({ ...t, courseId: c.courseId })) : []));
  return new Map(topics.filter((t) => typeof t.title === 'string').map(({ topicId, ...topic }) => [topicId, topic]));
}

/** Points for an SVG polyline of mastery over time in a `width` x `height` box (mastery is 0–1). */
export function progressLine(points: readonly { mastery: number }[], width: number, height: number): string {
  if (points.length === 0) return '';
  const step = points.length === 1 ? 0 : width / (points.length - 1);
  return points.map((p, i) => `${(i * step).toFixed(1)},${(height - Math.min(1, Math.max(0, p.mastery)) * height).toFixed(1)}`).join(' ');
}
