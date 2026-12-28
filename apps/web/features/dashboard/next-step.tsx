'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { isLesson, isOutline, loadBundle, outlinePath, type Catalog, type Loaded, type OutlineLesson } from '../lessons/bundles';
import { lessonsOf, loadCourseCounts, loadDoneLessons, type Counts } from '../lessons/progress';
import { studyHref } from './api';
import type { DashboardMessages } from './messages';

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

/** The first unfinished lesson, in course order, that this student can open: in the only course, or else in the started ones, last used first. */
export async function findNextStep(
  locale: Locale,
  courses: readonly Pick<Catalog['courses'][number], 'courseId'>[],
  load = { counts: loadCourseCounts, done: loadDoneLessons, bundle: loadBundle },
): Promise<Step> {
  if (courses.length === 0) return { kind: 'noCourses' };
  const listed = courses.map((c) => c.courseId);
  // The counts only choose between courses.
  const counts = listed.length === 1 ? new Map<string, Counts>() : await load.counts(locale);
  if (counts === undefined) return COURSES;
  let finished = 0;
  // The API lists the last used course first.
  for (const courseId of listed.length === 1 ? listed : [...counts.keys()].filter((id) => listed.includes(id))) {
    const count = counts.get(courseId);
    if (count && count.total > 0 && count.done >= count.total) {
      finished++;
      continue;
    }
    const [outline, done] = await Promise.all([load.bundle(outlinePath(locale, courseId), isOutline), load.done(courseId)]);
    if (outline.state !== 'ok' || done === undefined) return COURSES;
    const lessons = lessonsOf(outline.data);
    const open = lessons.filter((l) => !done.has(l.lessonId));
    const next = await firstToOpen(open, load.bundle);
    if (next === 'unknown') return COURSES;
    if (next) return { kind: 'lesson', courseId, lessonId: next.lessonId, title: next.title };
    if (lessons.length > 0 && open.length === 0) finished++;
  }
  return finished === courses.length ? { kind: 'allDone' } : COURSES;
}

export function StepView({ step, locale, m }: { step: Step; locale: Locale; m: DashboardMessages }) {
  if (step.kind === 'noCourses') return <p>{m.noCourses}</p>;
  const [text, href, label] =
    step.kind === 'lesson'
      ? [m.nextLesson(step.title), studyHref(locale, { type: 'lesson', id: step.lessonId, courseId: step.courseId }), m.start]
      : step.kind === 'allDone'
        ? [m.allDone, `/${locale}/exams`, m.toExams]
        : [m.noRecommendation, `/${locale}/courses`, m.toCourses];
  return (
    <>
      <p>{text}</p>
      <p className="qm-actions">
        <a className="qm-button" href={href}>
          {label}
        </a>
      </p>
    </>
  );
}

/** Two calls of up to 1 s after each other: the counts, then the outline with the done lessons. After this the card links to the course list. */
const STEP_MS = 2_500;

/** The next step, or the course list when it is not found in time. What it once shows stays, so nothing moves under a click. */
export function NextStep({ catalog, locale, m, onShown }: { catalog: Loaded<Catalog>; locale: Locale; m: DashboardMessages; onShown?: (() => void) | undefined }) {
  const [step, setStep] = useState<Step>();
  const courses = catalog.state === 'ok' ? catalog.data.courses : undefined;
  const failed = catalog.state !== 'ok' && catalog.state !== 'loading';
  useEffect(() => {
    const timer = setTimeout(() => setStep((shown) => shown ?? COURSES), failed ? 0 : STEP_MS);
    return () => clearTimeout(timer);
  }, [failed]);
  useEffect(() => {
    if (courses === undefined) return;
    let live = true;
    void findNextStep(locale, courses).then((found) => {
      if (live) setStep((shown) => shown ?? found);
    });
    return () => {
      live = false;
    };
  }, [courses, locale]);
  const shown = step !== undefined;
  useLayoutEffect(() => {
    if (shown) onShown?.();
  }, [shown, onShown]);
  return step ? <StepView step={step} locale={locale} m={m} /> : <p role="status">{m.findingNext}</p>;
}
