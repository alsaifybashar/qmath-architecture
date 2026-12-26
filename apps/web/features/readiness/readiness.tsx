'use client';

import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { isAvailable } from '../../components/shell/client-config';
import { useModuleStatuses, useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { practiceHref, type Catalog, type Loaded } from '../lessons/bundles';
import { plannerApi, type PlannerItem } from '../planner/api';
import { courseTopics, daysLeft, loadExam, loadMastery, type Exam, type Mastery, type TopicState } from './api';
import { readinessMessages, type ReadinessMessages } from './messages';

const SHOWN_TOPICS = 5;

/** Days to the next exam date in the planner and what to practise first for it. It loads by itself, so it never holds up the dashboard. */
export function Readiness({ locale, catalog }: { locale: Locale; catalog: Loaded<Catalog> }) {
  const planner = useShown('planner');
  const adaptive = isAvailable(useModuleStatuses(), 'adaptive');
  const [exam, setExam] = useState<Exam>();
  const [mastery, setMastery] = useState<Mastery>();
  const [saving, setSaving] = useState<'busy' | 'failed'>();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!planner) return;
    let live = true;
    void loadExam(new Date()).then(async (found) => {
      if (!live) return;
      setExam(found);
      if (typeof found !== 'object') return;
      const loaded = adaptive ? await loadMastery() : 'failed';
      if (live) setMastery(loaded);
    });
    return () => {
      live = false;
    };
  }, [planner, adaptive]);

  async function choose(item: PlannerItem, courseId: string) {
    setSaving('busy');
    const r = await plannerApi.update(item.itemId, { courseId });
    setSaving(r.ok ? undefined : 'failed');
    if (!r.ok) return;
    setExam({ ...item, courseId });
    // The form that was submitted goes away.
    heading.current?.focus();
  }

  if (!planner || exam === undefined) return null;
  return <ReadinessCard {...{ locale, catalog, exam, mastery, saving, heading }} now={new Date()} onChoose={(item, courseId) => void choose(item, courseId)} />;
}

interface CardProps {
  locale: Locale;
  catalog: Loaded<Catalog>;
  exam: Exam;
  mastery: Mastery | undefined;
  now: Date;
  saving?: 'busy' | 'failed' | undefined;
  heading?: Ref<HTMLHeadingElement>;
  onChoose: (item: PlannerItem, courseId: string) => void;
}

export function ReadinessCard({ locale, catalog, exam, mastery, now, saving, heading, onChoose }: CardProps) {
  const m = readinessMessages(locale);
  if (exam === 'signedOut') return null;
  return (
    <section className="qm-card qm-dash-wide" aria-labelledby="qm-readiness">
      <h2 id="qm-readiness" ref={heading} tabIndex={-1}>
        {m.heading}
      </h2>
      {exam === 'failed' ? (
        <p>{m.examUnavailable}</p>
      ) : exam === 'none' ? (
        <>
          <p>{m.noExam}</p>
          <p className="qm-actions">
            <a href={`/${locale}/planner`}>{m.addExam}</a>
          </p>
        </>
      ) : (
        <>
          <Countdown exam={exam} now={now} locale={locale} m={m} />
          <Course {...{ locale, catalog, exam, mastery, saving, onChoose, m }} />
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

function Course({ locale, catalog, exam, mastery, saving, onChoose, m }: Omit<CardProps, 'exam' | 'now' | 'heading'> & { exam: PlannerItem; m: ReadinessMessages }) {
  if (catalog.state === 'loading') return null;
  const courses = catalog.state === 'ok' ? catalog.data.courses : [];
  const course = courses.find((c) => c.courseId === exam.courseId);
  const form = <CourseForm courses={courses} initial={course?.courseId} saving={saving} onChoose={(courseId) => onChoose(exam, courseId)} m={m} />;
  if (courses.length > 0 && course === undefined) return form;
  if (course !== undefined && mastery === undefined) return null;
  const topics = course === undefined || !(mastery instanceof Map) ? [] : courseTopics(course, mastery);
  if (topics.length === 0) return <p>{m.topicsUnavailable}</p>;
  const list = (items: readonly TopicState[]) => (
    <ul className="qm-dash-topics">
      {items.map((t) => (
        <li key={t.topicId}>
          <a href={practiceHref(locale, exam.courseId ?? '', t.topicId)}>{t.title}</a>
          <span>{m.status[t.status]}</span>
        </li>
      ))}
    </ul>
  );
  const rest = topics.slice(SHOWN_TOPICS);
  return (
    <>
      <p>
        {course?.title}. {m.startWith}
      </p>
      {list(topics.slice(0, SHOWN_TOPICS))}
      {rest.length === 0 ? null : (
        <details>
          <summary>{m.moreTopics(rest.length)}</summary>
          {list(rest)}
        </details>
      )}
      {courses.length < 2 ? null : (
        // The key folds it again after a change.
        <details key={exam.courseId}>
          <summary>{m.changeCourse}</summary>
          {form}
        </details>
      )}
    </>
  );
}

/** The planner form does not ask for a course, so the student names it here once and the planner item keeps it. */
function CourseForm({ courses, initial, saving, onChoose, m }: { courses: Catalog['courses']; initial: string | undefined; saving: CardProps['saving']; onChoose: (courseId: string) => void; m: ReadinessMessages }) {
  const [courseId, setCourseId] = useState(initial ?? courses[0]?.courseId ?? '');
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
        <button type="submit" disabled={saving === 'busy'}>
          {m.showTopics}
        </button>
      </p>
      {saving === 'failed' ? <p role="alert">{m.saveFailed}</p> : null}
    </form>
  );
}
