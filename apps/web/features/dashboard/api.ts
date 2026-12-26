import type { AdaptiveComponents } from '@qmath/contracts/api';
import { practiceHref, type Catalog } from '../lessons/bundles';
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
