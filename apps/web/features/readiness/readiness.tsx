'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { isAvailable } from '../../components/shell/client-config';
import { useModuleStatuses, useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { catalogPath, isCatalog, practiceHref, type Catalog, type Loaded } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import type { PlannerItem } from '../planner/api';
import { TopicLessonName } from '../dashboard/topic-lesson';
import { useTopicLessons, type TopicLessons } from '../search/topic-lessons';
import { courseTopics, daysLeft, hasTopics, isAhead, loadExam, loadLearner, saveCourse, type Exam, type Learner, type TopicState } from './api';
import { readinessMessages, type ReadinessMessages } from './messages';
import './topics.css';

const SHOWN_TOPICS = 5;

/** Days to the next exam date in the planner and the topics of its course. It loads by itself, so it never holds up the exams. */
export function Readiness({ locale }: { locale: Locale }) {
  const planner = useShown('planner');
  const adaptive = isAvailable(useModuleStatuses(), 'adaptive');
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
    if (!planner || !loading) return;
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
  }, [planner, loading]);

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

  if (!planner) return null;
  return <ReadinessCard compact {...{ locale, catalog, exam, learner, now, saving, heading, lessonsOf, onNoExercise }} onChoose={(item, courseId) => void choose(item, courseId)} />;
}

interface CardProps {
  /** Above the exams: a date that is not set takes no card, only a link to add one. */
  compact?: boolean;
  locale: Locale;
  catalog: Loaded<Catalog>;
  exam: Exam | undefined;
  learner: Learner | 'failed' | undefined;
  now: Date;
  saving?: 'busy' | 'failed' | undefined;
  heading?: Ref<HTMLHeadingElement>;
  onChoose: (item: PlannerItem, courseId: string) => void;
  lessonsOf?: TopicLessons | undefined;
  /** A topic is shown that has no exercise to practise, so its lesson is wanted. */
  onNoExercise?: (() => void) | undefined;
}

export function ReadinessCard({ compact = false, locale, catalog, exam, learner, now, saving, heading, onChoose, lessonsOf, onNoExercise }: CardProps) {
  const m = readinessMessages(locale);
  if (exam === 'signedOut') return null;
  if (compact && exam === 'failed') return null;
  if (compact && (exam === undefined || exam === 'none')) {
    // Empty while it loads, so that the exams below do not move when the link comes.
    return <p className="qm-ready">{exam ? <a href={`/${locale}/planner`}>{m.addExam}</a> : null}</p>;
  }
  return (
    <section className="qm-card qm-ready" aria-labelledby="qm-readiness">
      <h2 id="qm-readiness" ref={heading} tabIndex={-1}>
        {m.heading}
      </h2>
      {exam === undefined ? (
        <p>{m.loading}</p>
      ) : exam === 'failed' ? (
        <p>{m.examUnavailable}</p>
      ) : exam === 'none' ? (
        <>
          <p>{m.noExam}</p>
          <p className="qm-actions">
            <a className="qm-button qm-button-secondary" href={`/${locale}/planner`}>{m.addExam}</a>
          </p>
        </>
      ) : (
        <>
          <Countdown exam={exam} now={now} locale={locale} m={m} />
          {catalog.state === 'loading' ? <p>{m.loading}</p> : <Course {...{ locale, exam, learner, saving, onChoose, lessonsOf, onNoExercise, m }} courses={catalog.state === 'ok' ? catalog.data.courses : []} />}
        </>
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
      <p>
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
  return (
    <>
      {learner === undefined ? (
        <p>{m.loading}</p>
      ) : learner === 'failed' || !hasTopics(course) ? (
        <p>
          {course.title}. {m.topicsUnavailable}
        </p>
      ) : (
        <TopicList {...{ course, learner, locale, lessonsOf, onNoExercise, m }} />
      )}
      {offered.every((c) => c === course) ? null : (
        // The key folds it again after a change.
        <details key={exam.courseId}>
          <summary>{m.changeCourse}</summary>
          {form}
        </details>
      )}
    </>
  );
}

type TopicListProps = Pick<CardProps, 'locale' | 'lessonsOf' | 'onNoExercise'> & { course: Catalog['courses'][number]; learner: Learner; m: ReadinessMessages };

function TopicList({ course, learner, locale, lessonsOf, onNoExercise, m }: TopicListProps) {
  const topics = courseTopics(course, learner, locale);
  const noExercise = topics.some((t) => !t.practice);
  useEffect(() => {
    if (noExercise) onNoExercise?.();
  }, [noExercise, onNoExercise]);
  const list = (items: readonly TopicState[]) => (
    <ul className="qm-dash-topics">
      {items.map((t) => (
        <li key={t.topicId}>
          {t.practice ? <a href={practiceHref(locale, course.courseId, t.topicId)}>{t.title}</a> : <TopicLessonName name={t.title} lesson={lessonsOf?.(course.courseId, t.title)[0]} locale={locale} />}
          <span>{[t.practice || t.status !== 'new' ? m.status[t.status] : null, t.practice ? null : m.noExercises].filter(Boolean).join('. ')}</span>
        </li>
      ))}
    </ul>
  );
  const rest = topics.slice(SHOWN_TOPICS);
  return (
    <>
      <p>
        {course.title}. {topics[0] && learner.open.includes(topics[0].topicId) ? m.startWith : null} {topics.some((t) => t.practice && t.status === 'new') ? m.newMeans : null}
      </p>
      {list(topics.slice(0, SHOWN_TOPICS))}
      {rest.length === 0 ? null : (
        <details>
          <summary>{m.moreTopics(rest.length)}</summary>
          {list(rest)}
        </details>
      )}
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
      <p className="qm-actions">
        <label>
          {m.course}{' '}
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => (
              <option key={c.courseId} value={c.courseId}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="qm-button qm-button-secondary" disabled={saving === 'busy'}>
          {m.showTopics}
        </button>
      </p>
      {saving === 'failed' ? <p role="alert">{m.saveFailed}</p> : null}
    </form>
  );
}
