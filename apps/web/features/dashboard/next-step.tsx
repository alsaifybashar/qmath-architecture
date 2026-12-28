'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import type { Locale } from '../../i18n/config';
import type { Catalog, Loaded } from '../lessons/bundles';
import { studyHref } from './api';
import { COURSES, PROGRESS_MS, useLearning, type Step } from './learning';
import type { DashboardMessages } from './messages';

/** `quiet`: the page has its main action elsewhere, on the path. */
export function StepView({ step, locale, m, quiet = false }: { step: Step; locale: Locale; m: DashboardMessages; quiet?: boolean }) {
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
        <a className={quiet ? 'qm-button qm-button-secondary' : 'qm-button'} href={href}>
          {label}
        </a>
      </p>
    </>
  );
}

/** The next step, or the course list when it is not found in time (two calls of up to 1 s after each other). What it once shows stays, so nothing moves under a click. */
export function FoundStep({ found, onShown, ...view }: { found: Step | undefined; locale: Locale; m: DashboardMessages; quiet?: boolean; onShown?: (() => void) | undefined }) {
  const [step, setStep] = useState(found);
  useEffect(() => {
    if (found) return setStep((shown) => shown ?? found);
    const timer = setTimeout(() => setStep((shown) => shown ?? COURSES), PROGRESS_MS);
    return () => clearTimeout(timer);
  }, [found]);
  const shown = step !== undefined;
  useLayoutEffect(() => {
    if (shown) onShown?.();
  }, [shown, onShown]);
  return step ? <StepView step={step} {...view} /> : <p role="status">{view.m.findingNext}</p>;
}

/** For a page without the path: loads the step itself. */
export function NextStep({ catalog, ...view }: { catalog: Loaded<Catalog>; locale: Locale; m: DashboardMessages }) {
  return <FoundStep found={useLearning(catalog, view.locale)?.step} {...view} />;
}
