'use client';

import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { Locale } from '../../i18n/config';
import type { Catalog, Loaded } from '../lessons/bundles';
import { studyHref } from './api';
import { COURSES, PROGRESS_MS, useLearning, type Step } from './learning';
import type { DashboardMessages } from './messages';
import { useHeld } from './use-held';

/** `quiet`: the page has its main action elsewhere, on the path. */
export function StepView({ step, locale, m, quiet = false, actions }: { step: Step; locale: Locale; m: DashboardMessages; quiet?: boolean; actions?: Ref<HTMLParagraphElement> }) {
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
      <p className="qm-actions" ref={actions}>
        <a className={quiet ? 'qm-button qm-button-secondary' : 'qm-button'} href={href}>
          {label}
        </a>
      </p>
    </>
  );
}

/** The next step, or the course list until it is found. It follows a later one, but not under the pointer or the focus. */
export function FoundStep({ found, onShown, ...view }: { found: Step | undefined; locale: Locale; m: DashboardMessages; quiet?: boolean; onShown?: (() => void) | undefined }) {
  const actions = useRef<HTMLParagraphElement>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), PROGRESS_MS);
    return () => clearTimeout(timer);
  }, []);
  const step = useHeld(found ?? (slow ? COURSES : undefined), actions);
  const shown = step !== undefined;
  useLayoutEffect(() => {
    if (shown) onShown?.();
  }, [shown, onShown]);
  return step ? <StepView step={step} actions={actions} {...view} /> : <p role="status">{view.m.findingNext}</p>;
}

/** For a page without the path: loads the step itself. */
export function NextStep({ catalog, ...view }: { catalog: Loaded<Catalog>; locale: Locale; m: DashboardMessages }) {
  return <FoundStep found={useLearning(catalog, view.locale)?.step} {...view} />;
}
