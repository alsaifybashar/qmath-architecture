'use client';

import { useEffect, useRef, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { PageTop } from '../../components/shell/page-top';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import { Pip } from '../../components/mascot/pip';
import type { Locale } from '../../i18n/config';
import type { ApiResult, Problem } from '../exams/api';
import { exerciseMessages, problemText } from '../exercises/messages';
import { topicsById } from '../dashboard/api';
import { BookLinks, sectionsOf, useTitles } from '../lessons/book-links';
import { catalogPath, courseHref, coursesHref, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { useTopicLessons, type TopicLesson } from '../search/topic-lessons';
import { practiceMessages } from './messages';
import { StateScreen } from '../exams/state-screen';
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

/** The heading of the page, outside the gate of the module, with the way back to the course. */
export function PracticeTop({ locale, courseId }: Pick<Props, 'locale' | 'courseId'>) {
  const m = practiceMessages(locale);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  // A course without a lesson in this language has no page.
  const unlisted = catalog.state === 'ok' && !catalog.data.courses.some((c) => c.courseId === courseId);
  return <PageTop heading={m.title} back={unlisted ? { href: coursesHref(locale), label: m.backToCourses } : { href: courseHref(locale, courseId), label: m.backToCourse }} />;
}

/** Targeted practice (ADR-0055): a few single exercises on a topic or a course, each with a solution to open after an answer. */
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
  const listed = topicId === undefined || loaded === undefined ? undefined : topicsById(loaded).get(topicId);
  const name = topicId === undefined ? practiceMessages(locale).wholeCourse : listed?.title;
  const topic = topicId === undefined ? undefined : name;
  const sections = sectionsOf(listed ? [listed] : []);
  const titles = useTitles(sections);
  const lessons = useTopicLessons(locale, set?.ok === true && topic !== undefined)(courseId, topic);
  return (
    <div className="qm-set">
      <h2 ref={heading} tabIndex={-1}>
        {[course, name].filter(Boolean).join(': ') || exerciseMessages(locale).heading}
      </h2>
      <PracticeBody {...{ locale, owner, courseId, topicId, unlisted, set, lessons }} onRetry={() => reload(load.fresh)} onNew={() => reload(true)} />
      {/* Also without a set: the links need no API. */}
      {set === undefined ? null : <BookLinks {...{ locale, sections, titles }} />}
    </div>
  );
}

/** Why a set could not be loaded: sign in, or try again. */
export function SetProblem({ locale, problem, onRetry }: { locale: Locale; problem: Problem; onRetry: () => void }) {
  const m = practiceMessages(locale);
  const e = useSaleMessages(exerciseMessages(locale));
  if (problem.status === 401) return <SignInPrompt locale={locale} />;
  return (
    <StateScreen role="alert" pose="sad" text={problemText(e, locale, problem, m.loadFailed)}>
      <button type="button" className="qm-button" onClick={onRetry}>
        {m.retry}
      </button>
    </StateScreen>
  );
}

interface BodyProps extends Props {
  unlisted?: boolean;
  set: ApiResult<PracticeSet> | undefined;
  /** Those of the topic. They can arrive after the exercises. */
  lessons?: readonly TopicLesson[];
  onRetry: () => void;
  onNew: () => void;
}

export function PracticeBody({ locale, owner, courseId, topicId, unlisted = false, set, lessons = [], onRetry, onNew }: BodyProps) {
  const m = practiceMessages(locale);
  if (set === undefined) return <p role="status">{exerciseMessages(locale).loading}</p>;
  if (!set.ok) return <SetProblem {...{ locale, onRetry }} problem={set.problem} />;
  const { exercises, saved } = set.body;
  const empty = exercises.length === 0;
  const toCourse = unlisted ? coursesHref(locale) : courseHref(locale, courseId);
  return (
    <>
      {saved.repeats ? (
        <div className={empty ? 'qm-exam-state' : 'qm-notice'}>
          {empty ? <Pip size={96} /> : null}
          <p role="status">{empty ? m.nothingNew : topicId === undefined ? m.onlyRepeats : m.onlyRepeatsTopic}</p>
          <p className="qm-actions">
            <a className={`qm-button qm-to-lesson${empty ? '' : ' qm-button-secondary'}`} href={lessons[0]?.href ?? toCourse}>
              {lessons[0] ? m.toLesson : m.toCourse}
            </a>
            {topicId === undefined || unlisted ? null : <a href={practiceHref(locale, courseId)}>{m.toWholeCourse}</a>}
          </p>
        </div>
      ) : null}
      {empty ? null : (
        <SetExercises locale={locale} set={set.body} savedAs={[owner, courseId, topicId]}>
          {(finished) => (
            <div className="qm-set-foot">
              {saved.repeats || finished ? null : <p>{m.intro}</p>}
              <p className="qm-actions">
                <button type="button" className={finished ? 'qm-button' : 'qm-button-quiet'} onClick={onNew}>
                  {m.newSet}
                </button>
              </p>
              {/* Below everything to press, because the links arrive after the exercises. */}
              {saved.repeats || lessons.length === 0 ? null : (
                <p className="qm-actions qm-read-about">
                  <span>{m.readAbout}</span>
                  {lessons.slice(0, SHOWN_LESSONS).map((l) => (
                    <a key={l.href} href={l.href}>
                      {l.title}
                    </a>
                  ))}
                </p>
              )}
            </div>
          )}
        </SetExercises>
      )}
    </>
  );
}
