import type { ContentComponents } from '@qmath/contracts/api';
import type { Locale } from '../../../i18n/config';
import type { ApiResult } from '../../exams/api';
import { withRetry } from '../../exercises/api';
import { isOutline, loadBundle, outlinePath, type Loaded, type Outline } from '../../lessons/bundles';
import { countDone, lessonsOf, progressApi, type Counts, type DoneLessons } from '../../lessons/progress';
import { flushQueue } from '../../lessons/save-queue';
import { after, firstToOpen, PROGRESS_MS, type Courses, type Path } from '../learning';

const MAX_CARDS = 4;
/** What takes longer counts as failed, until it comes after all. */
const GIVE_UP_MS = 10_000;
/** The lessons that wait to be saved go first, so that the progress has them, but not at any price. */
const SAVE_MS = 1_000;

interface Load {
  /** The started courses, the last used first; undefined when nobody could say. */
  started: () => Promise<ContentComponents['schemas']['CourseProgress'][] | undefined>;
  done: (courseId: string) => Promise<DoneLessons | undefined>;
  /** `loading`: not there in time. */
  outline: (courseId: string) => Promise<Loaded<Outline>>;
  bundle: typeof loadBundle;
}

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
  /** Nothing is left of what was started. `all`: nor of any other course. */
  | { finished: Courses[number]; all: boolean }
  /** None is started. */
  | 'choose'
  /** The progress could not be read, or not yet, so nobody knows which courses are started. */
  | 'unknown'
  | 'failed'
  | 'signedOut';

async function readLessons(courseId: string, load: Load): Promise<ActiveCourse['lessons'] | 'finished' | 'empty'> {
  const [outline, done] = await Promise.all([load.outline(courseId), load.done(courseId)]);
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
async function loadActive(courses: Courses, load: Load): Promise<Active> {
  const [first] = courses;
  if (!first) return 'choose';
  const only = courses.length === 1 ? readLessons(first.courseId, load) : undefined;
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
    const read = await Promise.all(batch.map(async (course) => ({ course, lessons: await (only ?? readLessons(course.courseId, load)) })));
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
  if (last) return { finished: last, all: finished.size === courses.length };
  return started || only ? 'choose' : 'unknown';
}

/**
 * Shows what is known after 2.5 s, and again each time something late arrives, so that one slow answer holds back nothing else.
 * Each request is sent once, unless a lesson is saved meanwhile. That the student is signed out is shown at once.
 */
export async function watchActive(locale: Locale, courses: Courses, show: (active: Active) => void): Promise<void> {
  let signedOut = false;
  const noticed = async <T>(request: Promise<ApiResult<T>>) => {
    const got = await request;
    if (!got.ok && got.problem.status === 401) {
      signedOut = true;
      show('signedOut');
    }
    return got;
  };
  // One limit for the list and the done lessons; what starts after it has its own.
  let limit: Promise<undefined> | undefined = after(PROGRESS_MS);
  void limit.then(() => (limit = undefined));
  const asked = new Map<string, { request: () => Promise<unknown>; answer: Promise<unknown>; limit: Promise<undefined>; state?: 'there' | 'late' | 'failed' }>();
  /** Undefined when the answer is not there in time. */
  const ask = <T>(key: string, request: () => Promise<T>, failed: T, own = false): Promise<T | undefined> => {
    const found = asked.get(key) ?? { request, answer: request(), limit: (own ? undefined : limit) ?? after(PROGRESS_MS) };
    if (!asked.has(key)) {
      asked.set(key, found);
      void found.answer.then(() => {
        const late = found.state !== undefined;
        found.state = 'there';
        if (late) void run();
      });
      void found.limit.then(() => (found.state ??= 'late'));
      void after(GIVE_UP_MS).then(() => {
        if (found.state === 'there') return;
        found.state = 'failed';
        void run();
      });
    }
    return Promise.race([found.answer as Promise<T>, found.limit.then(() => (found.state === 'failed' ? failed : undefined))]);
  };
  // Once for all courses.
  let saved = false;
  const flushed = flushQueue(async (...lesson) => {
    const got = await progressApi.complete(...lesson);
    saved ||= got.ok;
    return got;
  });
  const waited = after(SAVE_MS);
  void Promise.race([flushed.then(() => true), waited]).then(async (inTime) => {
    if (inTime) return;
    await flushed;
    if (!saved) return;
    // What was read before the save is out of date, but stays until the new answer is there.
    for (const [key, found] of asked) {
      if (!key.startsWith('progress')) continue;
      const fresh = found.request();
      void fresh.then((answer) => {
        if (answer === undefined) return;
        found.answer = fresh;
        void run();
      });
    }
  });
  const read = async <T>(request: () => Promise<ApiResult<T>>) => {
    await Promise.race([flushed, waited]);
    const got = await withRetry(() => noticed(request()));
    return got.ok ? got.body : undefined;
  };
  const load: Load = {
    started: () => ask('progress', async () => listOf((await read(progressApi.courses))?.items), undefined),
    done: (id) =>
      ask(`progress ${id}`, async () => {
        const lessons = listOf((await read(() => progressApi.lessons(id)))?.lessons);
        return lessons && new Set(lessons.filter((l) => l.status === 'completed').map((l) => l.lessonId));
      }, undefined),
    outline: async (id) => (await ask<Loaded<Outline>>(`outline ${id}`, () => loadBundle(outlinePath(locale, id), isOutline), { state: 'error' }, true)) ?? { state: 'loading' },
    // Only for the check of a premium lesson: not known in time is not the same as locked.
    bundle: async (path, guard) => (await ask(path, () => loadBundle(path, guard), { state: 'error' }, true)) ?? { state: 'error' },
  };
  let runs = 0;
  let newest = 0;
  async function run() {
    const n = ++runs;
    const active = await loadActive(courses, load);
    if (n < newest) return;
    newest = n;
    show(signedOut ? 'signedOut' : active);
  }
  await run();
}

const listOf = <T>(list: T[] | undefined) => (Array.isArray(list) ? list : undefined);
