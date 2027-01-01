'use client';

import { useEffect, useRef, useState, type Ref } from 'react';
import type { Locale } from '../../i18n/config';
import { studyHref } from './api';
import { COURSES, PROGRESS_MS, type Step } from './learning';
import type { DashboardMessages } from './messages';
import { useHeld } from './use-held';

export function StepView({ step, locale, m, actions, secondary }: { step: Step; locale: Locale; m: DashboardMessages; actions?: Ref<HTMLParagraphElement>; /** Where another button of the page is the main one. */ secondary?: boolean | undefined }) {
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
        <a className={secondary ? 'qm-button qm-button-secondary' : 'qm-button'} href={href}>
          {label}
        </a>
      </p>
    </>
  );
}

/** The next step, or the course list until it is found. It follows a later one, but not under the pointer or the focus. */
export function FoundStep({ found, ...view }: { found: Step | undefined; locale: Locale; m: DashboardMessages; secondary?: boolean | undefined }) {
  const actions = useRef<HTMLParagraphElement>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), PROGRESS_MS);
    return () => clearTimeout(timer);
  }, []);
  const step = useHeld(found ?? (slow ? COURSES : undefined), actions);
  return step ? <StepView step={step} actions={actions} {...view} /> : <p role="status">{view.m.findingNext}</p>;
}
