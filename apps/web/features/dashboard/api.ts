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
      signal: init.signal ?? AbortSignal.timeout(10_000),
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
  recommendations: (signal?: AbortSignal) => call<{ items: Recommendation[] }>('/recommendations', { signal: signal ?? null }),
  dismiss: (recommendationId: string, snoozeDays?: number) =>
    call<undefined>(`/recommendations/${encodeURIComponent(recommendationId)}/dismiss`, { method: 'POST', body: JSON.stringify(snoozeDays === undefined ? {} : { snoozeDays }) }),
};

const SHOWN_REVIEWS = 3;
/** 5 topics of at most 10 exercises: content answers for 50 at a time. */
const REVIEW_BATCH = 5;
const REVIEWS_MS = 5_000;
/** Short, because the "study next" card offers nothing to press until the check ends. */
const NEXT_MS = 1_000;

export const readExercises = (ids: readonly string[], signal: AbortSignal) =>
  callApi<{ items: Pick<Exercise, 'exerciseId'>[] }>(`/content/v1/exercises?ids=${ids.map(encodeURIComponent).join(',')}`, { signal });

/**
 * Shows the first due topics with an exercise the student can open, as they are found. Only content knows that (ADR-0055):
 * an exercise goes offline with its lesson, and may not exist in the student's language. When content is down there is
 * nothing to practise either. One time limit covers all the calls.
 */
export async function openReviews(due: readonly Review[], show: (found: Review[]) => void, read = readExercises, signal = AbortSignal.timeout(REVIEWS_MS)): Promise<void> {
  const found: Review[] = [];
  for (let i = 0; i < due.length && found.length < SHOWN_REVIEWS; i += REVIEW_BATCH) {
    const batch = due.slice(i, i + REVIEW_BATCH);
    const exercises = await read(batch.flatMap((t) => t.exerciseIds), signal);
    if (!exercises.ok) return;
    const open = new Set(exercises.body.items.map((e) => e.exerciseId));
    found.push(...batch.filter((t) => t.exerciseIds.some((id) => open.has(id))));
    show(found.slice(0, SHOWN_REVIEWS));
  }
}

const content = {
  exercises: readExercises,
  outline: (locale: Locale, courseId: string, signal: AbortSignal) => loadBundle(outlinePath(locale, courseId), isOutline, (path, init) => fetch(path, { ...init, signal })),
};

type Loading = Promise<Loaded<Catalog>>;

/** False when practice on the topic of an exercise that content does not serve would be empty too. True when the catalogue cannot tell. */
function hasPractice({ courseId, topicId }: Recommendation, catalog: Loaded<Catalog> | undefined): boolean {
  if (catalog?.state !== 'ok') return true;
  // The catalogue lists every course with a lesson in this language, and an exercise is live only with its lesson.
  if (!catalog.data.courses.some((c) => c.courseId === courseId)) return false;
  return topicId === undefined || topicsById(catalog.data).get(topicId)?.hasExercises !== false;
}

/**
 * The first recommendation that opens in the student's language, which adaptive does not know: a lesson is in the static outline of
 * its course. An exercise opens practice on its topic, so it counts when content serves it or the topic has another one. One that
 * could not be checked in time counts as open, so a failure hides nothing.
 */
export async function firstOpen(items: readonly Recommendation[], locale: Locale, catalog: Loading, signal = AbortSignal.timeout(NEXT_MS), read = content): Promise<Recommendation | undefined> {
  const ids = items.filter((r) => r.type === 'exercise').map((r) => r.id);
  const courseIds = new Set(items.flatMap((r) => (r.type === 'lesson' && r.courseId ? [r.courseId] : [])));
  const late = new Promise<undefined>((resolve) => (signal.aborted ? resolve(undefined) : signal.addEventListener('abort', () => resolve(undefined), { once: true })));
  const [exercises, listed, outlines] = await Promise.all([
    ids.length === 0 ? undefined : read.exercises(ids, signal),
    ids.length === 0 ? undefined : Promise.race([catalog, late]),
    Promise.all([...courseIds].map(async (id) => [id, await read.outline(locale, id, signal)] as const)).then((loaded) => new Map(loaded)),
  ]);
  const served = exercises?.ok && Array.isArray(exercises.body?.items) ? new Set(exercises.body.items.map((e) => e.exerciseId)) : undefined;
  return items.find((r) => {
    if (r.type === 'exercise') return served === undefined || served.has(r.id) || hasPractice(r, listed);
    const course = r.type === 'lesson' && r.courseId ? outlines.get(r.courseId) : undefined;
    if (course?.state === 'ok') return findLesson(course.data, r.id) !== undefined;
    return !(course?.state === 'error' && course.missing);
  });
}

/** `top` if it opens, else the best other recommendation that does; null when none does. One time limit covers all the calls. */
export async function openNext(top: Recommendation, locale: Locale, catalog: Loading, list = dashboardApi.recommendations, read = content): Promise<Recommendation | null> {
  const signal = AbortSignal.timeout(NEXT_MS);
  const found = await firstOpen([top], locale, catalog, signal, read);
  if (found) return found;
  const more = await list(signal);
  const others = more.ok && Array.isArray(more.body?.items) ? more.body.items.filter((r) => r.recommendationId !== top.recommendationId) : [];
  return (await firstOpen(others, locale, catalog, signal, read)) ?? null;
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
