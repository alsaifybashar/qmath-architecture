'use client';

import { useEffect, useState } from 'react';
import { useConfigSettled } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import type { ApiResult } from '../exams/api';
import { withRetry } from '../exercises/api';
import { useStudy } from '../island/focus/store';
import { isLesson, isOutline, loadBundle, outlinePath, type Catalog, type Loaded, type Outline, type OutlineLesson } from '../lessons/bundles';
import { lessonsOf, loadCourseCounts, loadDoneLessons, progressApi, type Counts, type DoneLessons } from '../lessons/progress';
import { flushQueue } from '../lessons/save-queue';

export type Courses = readonly Pick<Catalog['courses'][number], 'courseId' | 'title'>[];
/** What to do without a recommendation: `courses` is the safe answer whenever something is unknown. */
export type Step = { kind: 'lesson'; courseId: string; lessonId: string; title: string } | { kind: 'courses' | 'allDone' | 'noCourses' };

export const COURSES: Step = { kind: 'courses' };

/** The first of `lessons` that this student can open; `unknown` when that could not be checked. */
export async function firstToOpen(lessons: readonly OutlineLesson[], bundle: typeof loadBundle): Promise<OutlineLesson | 'unknown' | undefined> {
  const [first] = lessons;
  if (!first?.premium) return first;
  // Asked once: the entitlement is the same for every premium lesson.
  const { state } = await bundle(first.bundlePath ?? '', isLesson);
  if (state === 'error') return 'unknown';
  return state === 'ok' ? first : lessons.find((l) => !l.premium);
}

/** `choose`: several courses, and none is started or it is not known which. */
export type Path = { outline: Outline; done: DoneLessons | undefined; current: string | undefined } | 'choose' | 'failed' | 'signedOut';
/** The path, and the step to offer when there is no recommendation. Both come from one load, so they never disagree. */
export interface Learning {
  path: Path;
  step: Step;
}

const FAILED: Learning = { path: 'failed', step: COURSES };

/** The only course, or else the started one used last that still has a lesson this student can open. */
export async function loadLearning(locale: Locale, courses: Courses, load = { counts: loadCourseCounts, done: loadDoneLessons, bundle: loadBundle }): Promise<Learning> {
  if (courses.length === 0) return { path: 'choose', step: { kind: 'noCourses' } };
  const listed = courses.map((c) => c.courseId);
  // The counts only choose between courses.
  const counts = listed.length === 1 ? new Map<string, Counts>() : await load.counts(locale);
  if (counts === undefined) return { path: 'choose', step: COURSES };
  // The API lists the last used course first.
  const started = listed.length === 1 ? listed : [...counts.keys()].filter((id) => listed.includes(id));
  const unfinished = started.filter((id) => {
    const count = counts.get(id);
    return !count || count.total === 0 || count.done < count.total;
  });
  let finished = started.length - unfinished.length;
  let path: Path = 'choose';
  for (const courseId of unfinished.length > 0 ? unfinished : started.slice(0, 1)) {
    const [outline, done] = await Promise.all([load.bundle(outlinePath(locale, courseId), isOutline), load.done(courseId)]);
    if (outline.state !== 'ok') return path === 'choose' ? FAILED : { path, step: COURSES };
    const lessons = lessonsOf(outline.data);
    if (lessons.length === 0) continue;
    if (!done) return { path: { outline: outline.data, done, current: undefined }, step: COURSES };
    const open = lessons.filter((l) => !done.has(l.lessonId));
    const next = await firstToOpen(open, load.bundle);
    const current = typeof next === 'object' ? next : undefined;
    if (path === 'choose' || current) path = { outline: outline.data, done, current: current?.lessonId };
    if (current) return { path, step: { kind: 'lesson', courseId, lessonId: current.lessonId, title: current.title } };
    if (next === 'unknown') return { path, step: COURSES };
    if (open.length === 0 && unfinished.length > 0) finished++;
  }
  return { path, step: finished === courses.length ? { kind: 'allDone' } : COURSES };
}

/** The path shows the static lessons without the progress after this. The next step of the dashboard waits as long. */
export const PROGRESS_MS = 2_500;
/** An outline that takes longer does not come, so that it does not hold back the late progress of the other courses. */
const OUTLINE_MS = 10_000;

const memo = <T>(load: (key: string) => Promise<T>) => {
  const loads = new Map<string, Promise<T>>();
  return (key: string) => {
    const found = loads.get(key) ?? load(key);
    loads.set(key, found);
    return found;
  };
};

const after = (ms: number) => new Promise<undefined>((resolve) => setTimeout(resolve, ms, undefined));

/** The started courses, the last used first; undefined when nobody could say. */
async function loadStarted(get: typeof progressApi.courses) {
  await flushQueue(progressApi.complete);
  const got = await withRetry(get);
  return got.ok && Array.isArray(got.body?.items) ? got.body.items : undefined;
}

export interface Load {
  counts: typeof loadCourseCounts;
  started: () => ReturnType<typeof loadStarted>;
  done: typeof loadDoneLessons;
  /** `loading`: not there in time. */
  outline: (path: string) => Promise<Loaded<Outline>>;
  bundle: typeof loadBundle;
}

/** Shows what is known in time, and again when the rest arrives late. The second time uses the answers of the first. */
export async function watchProgress<T>(run: (load: Load) => Promise<T>, whenSignedOut: T, show: (loaded: T) => void): Promise<void> {
  let signedOut = false;
  const noticed = async <T>(request: Promise<ApiResult<T>>) => {
    const got = await request;
    if (!got.ok && got.problem.status === 401) signedOut = true;
    return got;
  };
  const counts = memo((key) => loadCourseCounts(key, () => noticed(progressApi.courses())));
  const started = memo(() => loadStarted(() => noticed(progressApi.courses())));
  const done = memo((courseId) => loadDoneLessons(courseId, (id) => noticed(progressApi.lessons(id))));
  const bundles = new Map<string, Promise<Loaded<unknown>>>();
  const bundle: typeof loadBundle = <T>(path: string, guard: (v: unknown) => v is T) => {
    const found = bundles.get(path) ?? loadBundle(path, guard);
    bundles.set(path, found);
    return found as Promise<Loaded<T>>;
  };
  let late = false;
  const inTime = <T>(load: Promise<T>, limit: Promise<undefined>) => Promise.race([load, limit.then(() => void (late = true))]);
  // One limit for the counts and the done lessons. An outline and the check of a premium lesson can start after them and have their own.
  const limit = after(PROGRESS_MS);
  const tell = (loaded: T) => show(signedOut ? whenSignedOut : loaded);
  const outline = (path: string) => bundle(path, isOutline);
  tell(
    await run({
      counts: (key) => inTime(counts(key), limit),
      started: () => inTime(started(''), limit),
      done: (id) => inTime(done(id), limit),
      outline: async (path) => (await inTime(outline(path), after(PROGRESS_MS))) ?? { state: 'loading' },
      bundle: async (path, guard) => ((await (path.endsWith('/outline.json') ? bundle(path, guard) : inTime(bundle(path, guard), after(PROGRESS_MS)))) ?? { state: 'error' }),
    }),
  );
  if (late) tell(await run({ counts, started: () => started(''), done, outline: async (path) => (await Promise.race([outline(path), after(OUTLINE_MS)])) ?? { state: 'error' }, bundle }));
}

export const watchLearning = (locale: Locale, courses: Courses, show: (learning: Learning) => void) =>
  watchProgress((load) => loadLearning(locale, courses, load), { path: 'signedOut', step: COURSES }, show);

/** In maintenance ModuleGate unmounts the page when the config answers and mounts another, so the load waits for it, but not long. */
const CONFIG_MS = 1_000;

/** What `watch` shows for the courses of the catalogue, or `failed` without one. Undefined while it loads. `watch` must be the same function on every render. */
export function useWatched<T>(catalog: Loaded<Catalog>, locale: Locale, watch: (locale: Locale, courses: Courses, show: (loaded: T) => void) => Promise<void>, failed: T): T | undefined {
  const [shown, setShown] = useState<T>();
  const settled = useConfigSettled();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), CONFIG_MS);
    return () => clearTimeout(timer);
  }, []);
  const ready = settled || waited;
  const courses = catalog.state === 'ok' ? catalog.data.courses : undefined;
  const { returns } = useStudy();
  useEffect(() => {
    // What may be another student does not see the lessons of the one before.
    setShown(undefined);
    if (!courses || !ready) return;
    let live = true;
    void watch(locale, courses, (loaded) => {
      if (live) setShown(() => loaded);
    });
    return () => {
      live = false;
    };
  }, [courses, locale, ready, returns, watch]);
  return courses || catalog.state === 'loading' ? shown : failed;
}

export const useLearning = (catalog: Loaded<Catalog>, locale: Locale) => useWatched(catalog, locale, watchLearning, FAILED);
