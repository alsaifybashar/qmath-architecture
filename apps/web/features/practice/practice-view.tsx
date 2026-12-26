'use client';

import { useEffect, useRef, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import type { ApiResult, Problem } from '../exams/api';
import { exerciseMessages, problemText } from '../exercises/messages';
import { topicsById } from '../dashboard/api';
import { catalogPath, courseHref, coursesHref, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { useTopicLessons, type TopicLesson } from '../search/topic-lessons';
import { practiceMessages } from './messages';
import { clearOthers, loadSaved, newSet, openSet, save, type PracticeSet } from './practice-set';
import { SetExercises } from './set-exercises';

const SHOWN_LESSONS = 3;

interface Props {
  locale: Locale;
  /** The signed-in student (student-id.ts). */
  owner: string | undefined;
  courseId: string;
  topicId: string | undefined;
}

/** Targeted practice (ADR-0055): a few single exercises on a topic or a course, each with its solution at once. */
export function PracticeView({ locale, owner, courseId, topicId }: Props) {
  const [set, setSet] = useState<ApiResult<PracticeSet>>();
  // A new object loads again; `fresh` skips the saved set.
  const [load, setLoad] = useState({ fresh: false });
  const heading = useRef<HTMLHeadingElement>(null);
  const catalog = useBundle(catalogPath(locale), isCatalog);

  // Before the set is read, and not again for a new one.
  useEffect(() => clearOthers(owner), [owner]);

  useEffect(() => {
    let live = true;
    setSet(undefined);
    const saved = loadSaved(owner, courseId, topicId);
    void (load.fresh ? newSet(courseId, topicId, saved) : openSet(courseId, topicId, saved)).then((opened) => {
      if (!live) return;
      if (opened.ok) save(owner, courseId, topicId, opened.body.saved);
      setSet(opened);
    });
    return () => {
      live = false;
    };
  }, [owner, courseId, topicId, load]);

  function reload(fresh: boolean) {
    setLoad({ fresh });
    // The button that was pressed goes away with the old set.
    heading.current?.focus();
  }

  const loaded = catalog.state === 'ok' ? catalog.data : undefined;
  const course = loaded?.courses.find((c) => c.courseId === courseId)?.title;
  // The catalogue lists only courses with a lesson in this language.
  const unlisted = loaded !== undefined && course === undefined;
  const name = topicId === undefined ? practiceMessages(locale).wholeCourse : loaded && topicsById(loaded).get(topicId)?.title;
  const topic = topicId === undefined ? undefined : name;
  const lessons = useTopicLessons(locale, set?.ok === true && topic !== undefined)(courseId, topic);
  // Not known yet, or known by name.
  const readable = topicId !== undefined && (catalog.state === 'loading' || topic !== undefined);
  return (
    <div className="qm-panel">
      <h2 ref={heading} tabIndex={-1}>
        {[course, name].filter(Boolean).join(': ') || exerciseMessages(locale).heading}
      </h2>
      <PracticeBody {...{ locale, owner, courseId, topicId, unlisted, set, lessons, readable }} onRetry={() => reload(load.fresh)} onNew={() => reload(true)} />
    </div>
  );
}

/** Why a set could not be loaded: sign in, or try again. */
export function SetProblem({ locale, problem, onRetry }: { locale: Locale; problem: Problem; onRetry: () => void }) {
  const m = practiceMessages(locale);
  const e = useSaleMessages(exerciseMessages(locale));
  if (problem.status === 401) return <SignInPrompt locale={locale} />;
  return (
    <div role="alert" className="qm-notice">
      <p>{problemText(e, locale, problem, m.loadFailed)}</p>
      <button type="button" onClick={onRetry}>
        {m.retry}
      </button>
    </div>
  );
}

/** Links to the lessons of the topic. Their place is kept from the start, because they come after the exercises below them, and stays empty when there are none. */
function ReadAbout({ locale, lessons, readable }: { locale: Locale; lessons: readonly TopicLesson[]; readable: boolean }) {
  const [kept] = useState(readable);
  if (!kept) return null;
  return (
    <p className="qm-read-about">
      {lessons.length === 0 ? null : (
        <>
          <span>{practiceMessages(locale).readAbout}</span>
          {lessons.slice(0, SHOWN_LESSONS).map((l) => (
            <a key={l.href} href={l.href}>
              {l.title}
            </a>
          ))}
        </>
      )}
    </p>
  );
}

interface BodyProps extends Props {
  unlisted?: boolean;
  set: ApiResult<PracticeSet> | undefined;
  /** Those of the topic. They can arrive after the exercises. */
  lessons?: readonly TopicLesson[];
  /** The topic can still turn out to have lessons. */
  readable?: boolean;
  onRetry: () => void;
  onNew: () => void;
}

export function PracticeBody({ locale, owner, courseId, topicId, unlisted = false, set, lessons = [], readable = false, onRetry, onNew }: BodyProps) {
  const m = practiceMessages(locale);
  if (set === undefined) return <p role="status">{exerciseMessages(locale).loading}</p>;
  if (!set.ok) return <SetProblem {...{ locale, onRetry }} problem={set.problem} />;
  const { exercises, saved } = set.body;
  return (
    <>
      {saved.repeats ? (
        <div className="qm-notice">
          <p role="status">{exercises.length === 0 ? m.nothingNew : topicId === undefined ? m.onlyRepeats : m.onlyRepeatsTopic}</p>
          <p className="qm-actions">
            <a className="qm-button qm-to-lesson" href={lessons[0]?.href ?? (unlisted ? coursesHref(locale) : courseHref(locale, courseId))}>
              {lessons[0] ? m.toLesson : m.toCourse}
            </a>
            {topicId === undefined || unlisted ? null : <a href={practiceHref(locale, courseId)}>{m.toWholeCourse}</a>}
          </p>
        </div>
      ) : (
        <>
          <p>{m.intro}</p>
          <ReadAbout locale={locale} lessons={lessons} readable={readable} />
        </>
      )}
      {exercises.length === 0 ? null : (
        <>
          <SetExercises locale={locale} set={set.body} savedAs={[owner, courseId, topicId]} />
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
