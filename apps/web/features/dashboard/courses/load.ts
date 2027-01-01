import type { Locale } from '../../../i18n/config';
import { outlinePath } from '../../lessons/bundles';
import { countDone, lessonsOf, type Counts } from '../../lessons/progress';
import { COURSES, firstToOpen, watchProgress, type Courses, type Load, type Path, type Step } from '../learning';

export const MAX_CARDS = 4;

export interface ActiveCourse {
  courseId: string;
  title: string;
  /** Undefined when nobody could say. */
  counts: Counts | undefined;
  lastActivityAt: string | undefined;
  lessons: Exclude<Path, string> | 'loading' | 'failed';
}

export type Active =
  /** `more`: how many active courses have no card. */
  | { courses: ActiveCourse[]; more: number }
  | { finished: Courses[number]; step: Step }
  /** None is started, or it is not known which. */
  | 'choose'
  | 'failed'
  | 'signedOut';

async function readLessons(locale: Locale, courseId: string, load: Pick<Load, 'done' | 'outline' | 'bundle'>): Promise<ActiveCourse['lessons'] | 'finished' | 'empty'> {
  const [outline, done] = await Promise.all([load.outline(outlinePath(locale, courseId)), load.done(courseId)]);
  if (outline.state !== 'ok') return outline.state === 'loading' ? 'loading' : 'failed';
  const lessons = lessonsOf(outline.data);
  if (lessons.length === 0) return 'empty';
  if (!done) return { outline: outline.data, done, current: undefined };
  const open = lessons.filter((l) => !done.has(l.lessonId));
  if (open.length === 0) return 'finished';
  const next = await firstToOpen(open, load.bundle);
  return { outline: outline.data, done, current: typeof next === 'object' ? next.lessonId : undefined };
}

/** The courses that are started and not finished, the last used first. The only course of the catalogue needs no start. */
export async function loadActive(locale: Locale, courses: Courses, load: Pick<Load, 'started' | 'done' | 'outline' | 'bundle'>): Promise<Active> {
  const [first] = courses;
  if (!first) return 'choose';
  const only = courses.length === 1 ? readLessons(locale, first.courseId, load) : undefined;
  const started = await load.started();
  const progress = new Map(started?.map((p) => [p.courseId, p]));
  const begun = only ? courses : [...progress.keys()].flatMap((id) => courses.find((c) => c.courseId === id) ?? []);
  const finished = new Set<string>();
  const unfinished = begun.filter(({ courseId }) => {
    const p = progress.get(courseId);
    const done = !only && p !== undefined && p.lessonsTotal > 0 && p.lessonsCompleted >= p.lessonsTotal;
    if (done) finished.add(courseId);
    return !done;
  });
  const cards: ActiveCourse[] = [];
  let at = 0;
  // Again only when a course turns out to have nothing left, which the counts do not always know.
  while (cards.length < MAX_CARDS && at < unfinished.length) {
    const batch = unfinished.slice(at, at + MAX_CARDS - cards.length);
    at += batch.length;
    const read = await Promise.all(batch.map(async (course) => ({ course, lessons: await (only ?? readLessons(locale, course.courseId, load)) })));
    for (const { course, lessons } of read) {
      if (lessons === 'finished') finished.add(course.courseId);
      else if (lessons !== 'empty') {
        const p = progress.get(course.courseId);
        const counts = typeof lessons === 'object' && lessons.done ? countDone(lessons.outline, lessons.done) : p && { done: p.lessonsCompleted, total: p.lessonsTotal };
        cards.push({ courseId: course.courseId, title: course.title, counts, lastActivityAt: p?.lastActivityAt, lessons });
      }
    }
  }
  if (cards.length > 0) return { courses: cards, more: unfinished.length - at };
  const last = begun.find((c) => finished.has(c.courseId));
  return last ? { finished: last, step: finished.size === courses.length ? { kind: 'allDone' } : COURSES } : 'choose';
}

export const watchActive = (locale: Locale, courses: Courses, show: (active: Active) => void) => watchProgress<Active>((load) => loadActive(locale, courses, load), 'signedOut', show);
