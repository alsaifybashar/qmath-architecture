'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { isLesson, isOutline, loadBundle, outlinePath, type Catalog, type Loaded } from '../lessons/bundles';
import { lessonsOf, loadCourseCounts, loadDoneLessons } from '../lessons/progress';
import { studyHref } from './api';
import type { DashboardMessages } from './messages';

/** What to do without a recommendation: `courses` is the safe answer whenever something is unknown. */
export type Step = { kind: 'lesson'; courseId: string; lessonId: string; title: string } | { kind: 'courses' | 'allDone' | 'noCourses' };

const COURSES: Step = { kind: 'courses' };

/** The first unfinished lesson, in course order, of the only course or else of the first started one. */
export async function findNextStep(
  locale: Locale,
  courses: readonly Pick<Catalog['courses'][number], 'courseId'>[],
  load = { counts: loadCourseCounts, done: loadDoneLessons, bundle: loadBundle },
): Promise<Step> {
  if (courses.length === 0) return { kind: 'noCourses' };
  const counts = await load.counts(locale);
  if (counts === undefined) return COURSES;
  let finished = 0;
  for (const { courseId } of courses) {
    const count = counts.get(courseId);
    if (count === undefined && courses.length > 1) continue;
    if (count && count.total > 0 && count.done >= count.total) {
      finished++;
      continue;
    }
    const [outline, done] = await Promise.all([load.bundle(outlinePath(locale, courseId), isOutline), load.done(courseId)]);
    if (outline.state !== 'ok' || done === undefined) return COURSES;
    const lessons = lessonsOf(outline.data);
    const next = lessons.find((l) => !done.has(l.lessonId));
    if (next) {
      // A premium lesson this student cannot open is no next step.
      if (next.premium && (await load.bundle(next.bundlePath ?? '', isLesson)).state !== 'ok') return COURSES;
      return { kind: 'lesson', courseId, lessonId: next.lessonId, title: next.title };
    }
    if (lessons.length > 0) finished++;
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

/** Links to the course list at once, and to something better when the static content and then the progress arrive. */
export function NextStep({ catalog, locale, m }: { catalog: Loaded<Catalog>; locale: Locale; m: DashboardMessages }) {
  const [step, setStep] = useState(COURSES);
  const courses = catalog.state === 'ok' ? catalog.data.courses : undefined;
  useEffect(() => {
    if (courses === undefined) return;
    let live = true;
    void findNextStep(locale, courses).then((found) => {
      if (live) setStep(found);
    });
    return () => {
      live = false;
    };
  }, [courses, locale]);
  return <StepView step={step} locale={locale} m={m} />;
}
