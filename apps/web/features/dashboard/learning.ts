'use client';

import { useEffect, useState } from 'react';
import { useConfigSettled } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import type { ApiResult } from '../exams/api';
import { isLesson, isOutline, loadBundle, outlinePath, type Catalog, type Loaded, type Outline, type OutlineLesson } from '../lessons/bundles';
import { lessonsOf, loadCourseCounts, loadDoneLessons, progressApi, type Counts, type DoneLessons } from '../lessons/progress';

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

const memo = <T>(load: (key: string) => Promise<T>) => {
  const loads = new Map<string, Promise<T>>();
  return (key: string) => {
    const found = loads.get(key) ?? load(key);
    loads.set(key, found);
    return found;
  };
};

/** Shows the lessons with what is known in time, and again when a late progress arrives. Every request is sent once. */
export async function watchLearning(locale: Locale, courses: Courses, show: (learning: Learning) => void): Promise<void> {
  let signedOut = false;
  const noticed = async <T>(request: Promise<ApiResult<T>>) => {
    const got = await request;
    if (!got.ok && got.problem.status === 401) signedOut = true;
    return got;
  };
  const counts = memo((key) => loadCourseCounts(key, () => noticed(progressApi.courses())));
  const done = memo((courseId) => loadDoneLessons(courseId, (id) => noticed(progressApi.lessons(id))));
  let late = false;
  const limit = new Promise<undefined>((resolve) => setTimeout(resolve, PROGRESS_MS, undefined));
  const inTime = <T>(load: Promise<T>) => {
    let settled = false;
    void load.then(() => (settled = true));
    return Promise.race([load, limit.then(() => void (late ||= !settled))]);
  };
  const tell = (learning: Learning) => show(signedOut ? { path: 'signedOut', step: COURSES } : learning);
  tell(await loadLearning(locale, courses, { counts: (key) => inTime(counts(key)), done: (id) => inTime(done(id)), bundle: loadBundle }));
  if (late) tell(await loadLearning(locale, courses, { counts, done, bundle: loadBundle }));
}

/** Undefined while it loads. It waits for the config, because in maintenance ModuleGate then unmounts the page and mounts another. */
export function useLearning(catalog: Loaded<Catalog>, locale: Locale): Learning | undefined {
  const [learning, setLearning] = useState<Learning>();
  const settled = useConfigSettled();
  const courses = catalog.state === 'ok' ? catalog.data.courses : undefined;
  useEffect(() => {
    if (!courses || !settled) return;
    let live = true;
    void watchLearning(locale, courses, (loaded) => {
      if (live) setLearning(loaded);
    });
    return () => {
      live = false;
    };
  }, [courses, locale, settled]);
  return courses || catalog.state === 'loading' ? learning : FAILED;
}
