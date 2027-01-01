import type { ContentComponents } from '@qmath/contracts/api';
import type { Locale } from '../../i18n/config';

type Schemas = ContentComponents['schemas'];
export type Catalog = Schemas['Catalog'];
export type Lesson = Schemas['Lesson'];
// The publisher adds `bundlePath` to each outline lesson, and `formulas` when the course has a formula sheet (packages/modules/src/content/publisher/bundle.ts); the
// contract does not list them yet.
export type OutlineLesson = Schemas['LessonSummary'] & { bundlePath?: string };
export type Outline = Omit<Schemas['CourseOutline'], 'chapters'> & { chapters: (Omit<Schemas['Chapter'], 'lessons'> & { lessons: OutlineLesson[] })[]; formulas?: boolean };

/** `missing`: there is no such file, so checking the connection does not help. */
export type Loaded<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'premium' } | { state: 'error'; missing?: true };

export const catalogPath = (locale: Locale) => `/content/v1/${locale}/catalog.json`;
export const outlinePath = (locale: Locale, courseId: string) => `/content/v1/${locale}/courses/${encodeURIComponent(courseId)}/outline.json`;
export const coursesHref = (locale: Locale) => `/${locale}/courses`;
export const courseHref = (locale: Locale, courseId: string) => `${coursesHref(locale)}/${encodeURIComponent(courseId)}`;
export const lessonHref = (locale: Locale, courseId: string, lessonId: string) => `${courseHref(locale, courseId)}/lessons/${encodeURIComponent(lessonId)}`;
export const notesHref = (locale: Locale) => `/${locale}/notes`;
export const ACCESS_PATH = '/api/content/v1/access';
/** A plain link: the lesson never calls the tutor (CLAUDE.md §2.10). */
export const tutorHref = (locale: Locale, lessonId: string, version: number) =>
  `/${locale}/tutor?${new URLSearchParams({ contextType: 'lesson', contextId: lessonId, lessonVersion: String(version) }).toString()}`;

export const practiceHref = (locale: string, courseId: string, topicId?: string) =>
  `/${locale}/practice/${[courseId, ...(topicId === undefined ? [] : [topicId])].map(encodeURIComponent).join('/')}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasStrings = (v: Record<string, unknown>, ...keys: string[]) => keys.every((k) => typeof v[k] === 'string');

export function isCatalog(v: unknown): v is Catalog {
  return isRecord(v) && Array.isArray(v['courses']) && v['courses'].every((c) => isRecord(c) && hasStrings(c, 'courseId', 'title'));
}

export function isOutline(v: unknown): v is Outline {
  return (
    isRecord(v) &&
    hasStrings(v, 'courseId', 'title') &&
    Array.isArray(v['chapters']) &&
    v['chapters'].every((c) => isRecord(c) && hasStrings(c, 'chapterId', 'title') && Array.isArray(c['lessons']) && c['lessons'].every((l) => isRecord(l) && hasStrings(l, 'lessonId', 'title')))
  );
}

export function isLesson(v: unknown): v is Lesson {
  return isRecord(v) && hasStrings(v, 'lessonId', 'title', 'body') && (v['widgets'] === undefined || Array.isArray(v['widgets']));
}

export function findLesson(outline: Outline, lessonId: string): OutlineLesson | undefined {
  return outline.chapters.flatMap((c) => c.lessons).find((l) => l.lessonId === lessonId);
}

/**
 * Reads a static bundle from the CDN; no module API is involved, so lessons load with every backend down. A premium
 * bundle refused for want of the entitlement cookie asks the content module for one (`GET /api/content/v1/access`)
 * and retries once. The cookie also comes for the free tier, which the bundle then refuses with 403. A 401 then means that the cookie did not arrive or is not valid, which says nothing about the tier.
 */
export async function loadBundle<T>(path: string, guard: (v: unknown) => v is T, fetchImpl: typeof fetch = fetch): Promise<Loaded<T>> {
  // Only our own static files: the outline names the path, so it is checked before any fetch.
  if (!/^\/content\/(v1|books)\//.test(path)) return { state: 'error' };
  try {
    let response = await fetchImpl(path);
    if ((response.status === 401 || response.status === 403) && path.startsWith('/content/v1/premium/')) {
      const access = await fetchImpl(ACCESS_PATH, { credentials: 'same-origin' });
      if (!access.ok) return { state: access.status === 403 || access.status === 401 ? 'premium' : 'error' };
      response = await fetchImpl(path);
      if (response.status === 403) return { state: 'premium' };
    }
    if (response.status === 404) return { state: 'error', missing: true };
    if (!response.ok) return { state: 'error' };
    const body: unknown = await response.json();
    return guard(body) ? { state: 'ok', data: body } : { state: 'error' };
  } catch {
    return { state: 'error' };
  }
}
