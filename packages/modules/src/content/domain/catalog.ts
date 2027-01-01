import type { ContentComponents } from '@qmath/contracts/api';

type Schemas = ContentComponents['schemas'];
export type Locale = 'en' | 'sv';
export type Catalog = Schemas['Catalog'];
export type CourseOutline = Schemas['CourseOutline'];
export type Lesson = Schemas['Lesson'];
export type Exercise = Schemas['Exercise'];
export type ExerciseList = Schemas['ExerciseList'];

export interface CatalogRow {
  course_id: string;
  slug: string;
  /** In the requested locale; null for a course saved without a title. */
  title: string | null;
  premium: boolean;
  topics: { topicId: string; title: string; hasExercises: boolean; bookSections?: Schemas['BookSection'][] }[];
}
export interface OutlineCourse {
  id: string;
  slug: string;
  title: string | null;
  /** `content.courses.chapters`, in order. */
  chapters: readonly { title: Record<Locale, string>; lessonIds: readonly string[] }[];
}
export interface OutlineLessonRow {
  lesson_id: string;
  premium: boolean;
  body: unknown;
}
export interface LessonRow {
  lesson_id: string;
  course_id: string;
  premium: boolean;
  topic_ids: string[];
  version: number;
  body: unknown;
}
export interface ExerciseRow {
  exercise_id: string;
  body: unknown;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function courseTitle({ title, slug }: { title: string | null; slug: string }): string {
  if (title !== null) return title;
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function toCatalog(locale: Locale, rows: readonly CatalogRow[]): Catalog {
  return { locale, courses: rows.map((r) => ({ courseId: r.course_id, title: courseTitle(r), premium: r.premium, topics: r.topics })) };
}

/**
 * The course's chapters that hold a published lesson, each with its lessons in lesson order. A lesson outside them goes
 * after them, in the `chapter: {id, title}` of its body (the dev seed), else in one chapter named after the course.
 */
export function toOutline(locale: Locale, course: OutlineCourse, rows: readonly OutlineLessonRow[]): CourseOutline {
  const title = courseTitle(course);
  const chapterId = (index: number) => `${course.id}-${index + 1}`;
  const chapters = new Map<string, CourseOutline['chapters'][number]>(
    course.chapters.map((c, i) => [chapterId(i), { chapterId: chapterId(i), title: c.title[locale], lessons: [] }]),
  );
  const placed = new Map(course.chapters.flatMap((c, i) => c.lessonIds.map((id) => [id, chapterId(i)] as const)));
  for (const row of rows) {
    const chapter = record(record(row.body)['chapter']);
    const id = placed.get(row.lesson_id) ?? (text(chapter['id']) || course.id);
    const entry = chapters.get(id) ?? { chapterId: id, title: text(chapter['title']) || title, lessons: [] };
    entry.lessons.push({ lessonId: row.lesson_id, title: text(record(row.body)['title']), premium: row.premium });
    chapters.set(id, entry);
  }
  return { courseId: course.id, title, chapters: [...chapters.values()].filter((c) => c.lessons.length > 0) };
}

export function toLesson(row: LessonRow): Lesson {
  const body = record(row.body);
  const widgets = Array.isArray(body['widgets'])
    ? body['widgets'].filter((w): w is Schemas['Widget'] => typeof record(w)['type'] === 'string')
    : undefined;
  return {
    lessonId: row.lesson_id,
    courseId: row.course_id,
    version: row.version,
    title: text(body['title']),
    body: text(body['markdown']),
    ...(widgets ? { widgets } : {}),
    ...(typeof body['tutorMode'] === 'string' ? { tutorMode: body['tutorMode'] } : {}),
  };
}

/** Whitelist projection: only fields that can never hold the answer key, answer rule, typical errors, tolerance, rubric or solution. */
export function toExercise(row: ExerciseRow): Exercise {
  const body = record(row.body);
  const options = Array.isArray(body['options']) && body['options'].every((o) => typeof o === 'string') ? (body['options'] as string[]) : undefined;
  const hints = Array.isArray(body['hints']) ? body['hints'].filter((h): h is string => typeof h === 'string') : [];
  const maxScore = body['maxScore'];
  const { rows, cols } = record(body['grid']);
  const randomNumbers = body['randomNumbers'] === true;
  return {
    exerciseId: row.exercise_id,
    type: text(body['type']),
    stem: randomNumbers ? '' : text(body['stem']),
    ...(randomNumbers ? { randomNumbers } : {}),
    ...(typeof maxScore === 'number' && maxScore >= 0 ? { maxScore } : {}),
    ...(options ? { options } : {}),
    ...(hints.length > 0 ? { hints } : {}),
    ...(typeof rows === 'number' && typeof cols === 'number' ? { grid: { rows, cols } } : {}),
  };
}
