'use client';

import { useEffect, useRef, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import type { ApiResult } from '../exams/api';
import type { Shown } from '../exercises/api';
import { exerciseMessages, problemText } from '../exercises/messages';
import { ExerciseItem } from '../exercises/views';
import { topicsById } from '../dashboard/api';
import { catalogPath, courseHref, coursesHref, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { practiceMessages } from './messages';
import { loadSaved, newSet, openSet, save, type PracticeSet } from './practice-set';

interface Props {
  locale: Locale;
  courseId: string;
  topicId: string | undefined;
}

/** Targeted practice (ADR-0055): a few single exercises on a topic or a course, each with its solution at once. */
export function PracticeView({ locale, courseId, topicId }: Props) {
  const [set, setSet] = useState<ApiResult<PracticeSet>>();
  // A new object loads again; `fresh` skips the saved set.
  const [load, setLoad] = useState({ fresh: false });
  const heading = useRef<HTMLHeadingElement>(null);
  const catalog = useBundle(catalogPath(locale), isCatalog);

  useEffect(() => {
    let live = true;
    setSet(undefined);
    const saved = loadSaved(courseId, topicId);
    void (load.fresh ? newSet(courseId, topicId, saved) : openSet(courseId, topicId, saved)).then((opened) => {
      if (!live) return;
      if (opened.ok) save(courseId, topicId, opened.body.saved);
      setSet(opened);
    });
    return () => {
      live = false;
    };
  }, [courseId, topicId, load]);

  function reload(fresh: boolean) {
    setLoad({ fresh });
    // The button that was pressed goes away with the old set.
    heading.current?.focus();
  }

  function onShown(exerciseId: string, shown: Shown) {
    const saved = loadSaved(courseId, topicId);
    if (saved === undefined) return;
    const attempt = { attemptId: '', ...shown, exerciseId, submittedAt: new Date().toISOString() };
    save(courseId, topicId, { ...saved, results: { ...saved.results, [exerciseId]: attempt } });
  }

  const loaded = catalog.state === 'ok' ? catalog.data : undefined;
  const course = loaded?.courses.find((c) => c.courseId === courseId)?.title;
  // The catalogue lists only courses with a lesson in this language.
  const unlisted = loaded !== undefined && course === undefined;
  const name = topicId === undefined ? practiceMessages(locale).wholeCourse : loaded && topicsById(loaded).get(topicId)?.title;
  return (
    <div className="qm-panel">
      <h2 ref={heading} tabIndex={-1}>
        {[course, name].filter(Boolean).join(': ') || exerciseMessages(locale).heading}
      </h2>
      <PracticeBody {...{ locale, courseId, topicId, unlisted, set, onShown }} onRetry={() => reload(load.fresh)} onNew={() => reload(true)} />
    </div>
  );
}

interface BodyProps extends Props {
  unlisted?: boolean;
  set: ApiResult<PracticeSet> | undefined;
  onShown: (exerciseId: string, shown: Shown) => void;
  onRetry: () => void;
  onNew: () => void;
}

export function PracticeBody({ locale, courseId, topicId, unlisted = false, set, onShown, onRetry, onNew }: BodyProps) {
  const m = practiceMessages(locale);
  const e = useSaleMessages(exerciseMessages(locale));
  if (set === undefined) return <p role="status">{e.loading}</p>;
  if (!set.ok) {
    if (set.problem.status === 401) return <SignInPrompt locale={locale} />;
    return (
      <div role="alert" className="qm-notice">
        <p>{problemText(e, locale, set.problem, m.loadFailed)}</p>
        <button type="button" onClick={onRetry}>
          {m.retry}
        </button>
      </div>
    );
  }
  const { exercises, saved } = set.body;
  return (
    <>
      {saved.repeats ? (
        <div role="status" className="qm-notice">
          <p>{exercises.length === 0 ? m.nothingNew : m.onlyRepeats}</p>
          <p className="qm-actions">
            <a className="qm-button" href={unlisted ? coursesHref(locale) : courseHref(locale, courseId)}>
              {m.toCourse}
            </a>
            {topicId === undefined || unlisted ? null : <a href={practiceHref(locale, courseId)}>{m.toWholeCourse}</a>}
          </p>
        </div>
      ) : (
        <p>{m.intro}</p>
      )}
      {exercises.length === 0 ? null : (
        <>
          <ol className="qm-exercises">
            {exercises.map((exercise, i) => (
              <ExerciseItem
                key={exercise.exerciseId}
                exercise={exercise}
                n={i + 1}
                locale={locale}
                m={e}
                latest={saved.results[exercise.exerciseId]}
                onShown={(shown) => onShown(exercise.exerciseId, shown)}
              />
            ))}
          </ol>
          <p className="qm-actions">
            <button type="button" onClick={onNew}>
              {m.newSet}
            </button>
          </p>
        </>
      )}
    </>
  );
}
