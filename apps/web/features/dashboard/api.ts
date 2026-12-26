import type { AdaptiveComponents } from '@qmath/contracts/api';
import { practiceHref, type Catalog } from '../lessons/bundles';

type Schemas = AdaptiveComponents['schemas'];
export type Dashboard = Schemas['Dashboard'];
export type Recommendation = Schemas['Recommendation'];

export type Topics = ReadonlyMap<string, { title: string; courseId: string }>;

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
  recommendations: () => call<{ items: Recommendation[] }>('/recommendations'),
  dismiss: (recommendationId: string, snoozeDays?: number) =>
    call<undefined>(`/recommendations/${encodeURIComponent(recommendationId)}/dismiss`, { method: 'POST', body: JSON.stringify(snoozeDays === undefined ? {} : { snoozeDays }) }),
};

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
export function topicsById(catalog: Catalog): Topics {
  const topics = catalog.courses.flatMap((c) => (Array.isArray(c.topics) ? c.topics.map((t) => ({ ...t, courseId: c.courseId })) : []));
  return new Map(topics.filter((t) => typeof t.title === 'string').map(({ topicId, title, courseId }) => [topicId, { title, courseId }]));
}

/** Points for an SVG polyline of mastery over time in a `width` x `height` box (mastery is 0–1). */
export function progressLine(points: readonly { mastery: number }[], width: number, height: number): string {
  if (points.length === 0) return '';
  const step = points.length === 1 ? 0 : width / (points.length - 1);
  return points.map((p, i) => `${(i * step).toFixed(1)},${(height - Math.min(1, Math.max(0, p.mastery)) * height).toFixed(1)}`).join(' ');
}
