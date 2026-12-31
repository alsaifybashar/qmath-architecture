'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { isAvailable, isOff } from '../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { catalogPath, isCatalog, practiceHref, type Catalog, type Loaded } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import type { PlannerItem } from '../planner/api';
import { Contained } from '../exercises/contained';
import { TopicLessonName } from '../dashboard/topic-lesson';
import { useTopicLessons, type TopicLessons } from '../search/topic-lessons';
import { courseTopics, daysLeft, hasTopics, isAhead, loadExam, loadLearner, saveCourse, type Exam, type Learner, type TopicState } from './api';
import { readinessMessages, type ReadinessMessages } from './messages';
import './topics.css';

/** Days to the next exam date in the planner and the topics of its course. It loads by itself, so it never holds up the exams. */
export function Readiness({ locale }: { locale: Locale }) {
  return isOff(useModuleStatuses(), 'planner') ? null : (
    <Contained fallback={null}>
      <Loading locale={locale} />
    </Contained>
  );
}

function Loading({ locale }: { locale: Locale }) {
  const settled = useConfigSettled();
  const statuses = useModuleStatuses();
  const [planner, adaptive] = [isAvailable(statuses, 'planner'), isAvailable(statuses, 'adaptive')];
  const [now, setNow] = useState(() => new Date());
  const [exam, setExam] = useState<Exam>();
  const [learner, setLearner] = useState<Learner | 'failed'>();
  const [saving, setSaving] = useState<'busy' | 'failed'>();
  const heading = useRef<HTMLHeadingElement>(null);
  const hasExam = typeof exam === 'object';

  const loading = exam === undefined;
  const catalog = useBundle(hasExam ? catalogPath(locale) : undefined, isCatalog);
  const [examWants, setExamWants] = useState(false);
  const onNoExercise = useCallback(() => setExamWants(true), []);
  const lessonsOf = useTopicLessons(locale, examWants);

  useEffect(() => {
    if (!settled || !planner || !loading) return;
    let live = true;
    const at = new Date();
    void loadExam(at).then((found) => {
      if (!live) return;
      setNow(at);
      setExam(found);
    });
    return () => {
      live = false;
    };
  }, [settled, planner, loading]);

  useEffect(() => {
    if (!hasExam) return;
    if (!adaptive) return setLearner('failed');
    let live = true;
    void loadLearner().then((loaded) => {
      if (live) setLearner(loaded);
    });
    return () => {
      live = false;
    };
  }, [hasExam, adaptive]);

  // A tab left open overnight: count the days again, and look for the next exam when this one has passed.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const at = new Date();
      setNow(at);
      if (typeof exam === 'object' && !isAhead(exam, at)) setExam(undefined);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [exam]);

  async function choose(item: PlannerItem, courseId: string) {
    setSaving('busy');
    const at = new Date();
    const saved = await saveCourse(item.itemId, courseId, at);
    setSaving(saved === undefined ? 'failed' : undefined);
    if (saved === undefined) return;
    setNow(at);
    setExam(saved);
    // The form that was submitted goes away.
    heading.current?.focus();
  }

  return <ReadinessCard {...{ locale, catalog, exam: planner ? exam : 'failed', learner, now, saving, heading, lessonsOf, onNoExercise }} onChoose={(item, courseId) => void choose(item, courseId)} />;
}

interface CardProps {
  locale: Locale;
  catalog: Loaded<Catalog>;
  exam: Exam | undefined;
  learner: Learner | 'failed' | undefined;
  now: Date;
  saving?: 'busy' | 'failed' | undefined;
  heading?: Ref<HTMLHeadingElement>;
  onChoose: (item: PlannerItem, courseId: string) => void;
  lessonsOf: TopicLessons;
  /** A topic is shown that has no exercise to practise, so its lesson is wanted. */
  onNoExercise: () => void;
}

export function ReadinessCard({ locale, catalog, exam, learner, now, saving, heading, onChoose, lessonsOf, onNoExercise }: CardProps) {
  const m = readinessMessages(locale);
  if (exam === 'signedOut') return null;
  return (
    <section className="qm-card qm-ready" aria-labelledby="qm-readiness">
      <h2 id="qm-readiness" ref={heading} tabIndex={-1}>
        {m.heading}
      </h2>
      {/* The card is as high in all states, so that the exams below stay where they are. */}
      {exam === undefined ? (
        <p>{m.loading}</p>
      ) : exam === 'failed' ? (
        <p>{m.examUnavailable}</p>
      ) : exam === 'none' ? (
        <>
          <p>{m.noExam}</p>
          <p>
            <a href={`/${locale}/planner`}>{m.addExam}</a>
          </p>
        </>
      ) : (
        <div className="qm-columns">
          <div>
            <Countdown exam={exam} now={now} locale={locale} m={m} />
          </div>
          <div>{catalog.state === 'loading' ? <p>{m.loading}</p> : <Course {...{ locale, exam, learner, saving, onChoose, lessonsOf, onNoExercise, m }} courses={catalog.state === 'ok' ? catalog.data.courses : []} />}</div>
        </div>
      )}
    </section>
  );
}

function Countdown({ exam, now, locale, m }: { exam: PlannerItem; now: Date; locale: Locale; m: ReadinessMessages }) {
  const days = daysLeft(exam.dueAt, now);
  return (
    <>
      <p>
        {days > 0 ? <span className="qm-number">{days}</span> : null} {m.daysLeft(days)}
      </p>
      <p className="qm-ready-quiet">
        {exam.title}, <time dateTime={exam.dueAt}>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(exam.dueAt))}</time>
      </p>
    </>
  );
}

type CourseProps = Pick<CardProps, 'locale' | 'learner' | 'saving' | 'onChoose' | 'lessonsOf' | 'onNoExercise'> & { exam: PlannerItem; courses: Catalog['courses']; m: ReadinessMessages };

function Course({ locale, courses, exam, learner, saving, onChoose, lessonsOf, onNoExercise, m }: CourseProps) {
  const course = courses.find((c) => c.courseId === exam.courseId);
  const offered = courses.filter(hasTopics);
  const form = <CourseForm courses={offered} current={exam.courseId} saving={saving} onChoose={(courseId) => onChoose(exam, courseId)} m={m} />;
  if (course === undefined) return offered.length > 0 ? form : <p>{m.topicsUnavailable}</p>;
  // The key folds it again after a change.
  const change = offered.every((c) => c === course) ? null : (
    <details key={exam.courseId}>
      <summary>{m.changeCourse}</summary>
      {form}
    </details>
  );
  if (learner === undefined) return <p>{m.loading}</p>;
  if (learner !== 'failed' && hasTopics(course)) return <TopicList {...{ course, learner, locale, lessonsOf, onNoExercise, change, m }} />;
  return (
    <>
      <p>
        {course.title}. {m.topicsUnavailable}
      </p>
      {change}
    </>
  );
}

type TopicListProps = Pick<CardProps, 'locale' | 'lessonsOf' | 'onNoExercise'> & { course: Catalog['courses'][number]; learner: Learner; /** The form for another course. */ change: ReactNode; m: ReadinessMessages };

function TopicList({ course, learner, locale, lessonsOf, onNoExercise, change, m }: TopicListProps) {
  const topics = courseTopics(course, learner, locale);
  const noExercise = topics.some((t) => !t.practice);
  useEffect(() => {
    if (noExercise) onNoExercise();
  }, [noExercise, onNoExercise]);
  const list = (items: readonly TopicState[]) => (
    <ul className="qm-dash-topics">
      {items.map((t) => (
        <li key={t.topicId}>
          {t.practice ? <a href={practiceHref(locale, course.courseId, t.topicId)}>{t.title}</a> : <TopicLessonName name={t.title} lesson={lessonsOf(course.courseId, t.title)[0]} locale={locale} />}
          <span>{[t.practice || t.status !== 'new' ? m.status[t.status] : null, t.practice ? null : m.noExercises].filter(Boolean).join('. ')}</span>
        </li>
      ))}
    </ul>
  );
  const rest = topics.slice(1);
  return (
    <>
      <p className="qm-ready-quiet">{course.title}</p>
      {list(topics.slice(0, 1))}
      <div className="qm-ready-folds">
        {rest.length === 0 ? null : (
          <details>
            <summary>{m.moreTopics(rest.length)}</summary>
            {topics.some((t) => t.practice && t.status === 'new') ? <p>{m.newMeans}</p> : null}
            {list(rest)}
          </details>
        )}
        {change}
      </div>
    </>
  );
}

/** The course is optional in the planner form, so the student can name or change it here, and the planner item keeps it. */
function CourseForm({ courses, current, saving, onChoose, m }: { courses: Catalog['courses']; current: string | undefined; saving: CardProps['saving']; onChoose: (courseId: string) => void; m: ReadinessMessages }) {
  const [courseId, setCourseId] = useState((courses.find((c) => c.courseId === current) ?? courses[0])?.courseId ?? '');
  function submit(event: FormEvent) {
    event.preventDefault();
    onChoose(courseId);
  }
  return (
    <form onSubmit={submit}>
      <p>{m.whichCourse}</p>
      <p className="qm-ready-course">
        <select aria-label={m.course} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          {courses.map((c) => (
            <option key={c.courseId} value={c.courseId}>
              {c.title}
            </option>
          ))}
        </select>
        {/* No `type`: it submits without one, and tokens.css fills each button that has it. */}
        <button className="qm-button qm-button-secondary" disabled={saving === 'busy'}>
          {m.showTopics}
        </button>
      </p>
      {saving === 'failed' ? <p role="alert">{m.saveFailed}</p> : null}
    </form>
  );
}
