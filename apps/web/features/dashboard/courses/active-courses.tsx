'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { LessonPath } from '../../../components/path/lesson-path';
import { pathMessages } from '../../../components/path/messages';
import { isAvailable } from '../../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../../components/shell/module-status';
import type { Locale } from '../../../i18n/config';
import { knowStudent } from '../../island/focus/store';
import type { MasteryList } from '../../island/progress/days';
import { STRONG } from '../../island/progress/strength';
import { useAnswer } from '../../island/progress/use-answer';
import { courseHref, coursesHref, findLesson, lessonHref, type Catalog, type Loaded } from '../../lessons/bundles';
import type { Counts } from '../../lessons/progress';
import { topicsById } from '../api';
import { useWatched, type Courses } from '../learning';
import { dashboardMessages } from '../messages';
import { useHeld } from '../use-held';
import './courses.css';
import { watchActive, type Active, type ActiveCourse } from './load';
import { activeMessages, dayText } from './messages';

/** Undefined while it loads. */
export const useActiveCourses = (catalog: Loaded<Catalog>, locale: Locale) => useWatched<Active>(catalog, locale, watchActive, 'failed');

interface Props {
  locale: Locale;
  catalog: Loaded<Catalog>;
  owner: string | undefined;
  /** The caller shows `SignInPrompt` then. Nothing is shown here. */
  onSignedOut: () => void;
  /** Something else than the loading card stands here: what waits for the courses can start. */
  onSettled?: () => void;
}

/** A card for each course the student is in the middle of, or what to do without one (ADR-0068). */
export function ActiveCourses({ locale, catalog, owner, onSignedOut, onSettled }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const active = useActiveCourses(catalog, locale);
  const shown = useHeld(active, area);
  const adaptive = isAvailable(useModuleStatuses(), 'adaptive');
  const { answer: mastery } = useAnswer<MasteryList>('/adaptive/v1/mastery', useConfigSettled() && adaptive);
  const signedOut = active === 'signedOut';
  // So that coming back to the tab is known to be the same student, and the courses stay.
  useEffect(() => knowStudent(owner), [owner]);
  useEffect(() => {
    if (signedOut) onSignedOut();
  }, [signedOut, onSignedOut]);
  const settled = shown !== undefined;
  useEffect(() => {
    if (settled) onSettled?.();
  }, [settled, onSettled]);
  if (signedOut || shown === 'signedOut') return null;
  const pm = pathMessages(locale);
  const courses = catalog.state === 'ok' ? catalog.data.courses : [];
  return (
    <div className="qm-active" ref={area}>
      {/* Always there, so that each change is read out. */}
      <p role="status" className="qm-active-sr">
        {shown === 'unknown' ? activeMessages(locale).unknown : statusText(shown, pm)}
      </p>
      {shown === undefined ? (
        <p className="qm-card qm-active-wait">{pm.loading}</p>
      ) : typeof shown === 'string' ? (
        <Choose failed={shown === 'failed'} note={shown === 'unknown' ? activeMessages(locale).unknown : undefined} courses={courses} locale={locale} />
      ) : 'finished' in shown ? (
        <Finished {...shown} locale={locale} />
      ) : (
        <Cards {...shown} strong={adaptive ? strongTopics(catalog, mastery) : undefined} locale={locale} />
      )}
    </div>
  );
}

const statusText = (active: Exclude<Active, 'signedOut'> | undefined, m: ReturnType<typeof pathMessages>) =>
  active === undefined ? m.loading : active === 'failed' ? m.failed : typeof active === 'object' && 'courses' in active && active.courses.some((c) => typeof c.lessons === 'object' && !c.lessons.done) ? m.progressDown : null;

/** By course: its topics, and how many are strong; `done` is undefined until adaptive answers, and when it does not. */
function strongTopics(catalog: Loaded<Catalog>, mastery: ReturnType<typeof useAnswer<MasteryList>>['answer']): ReadonlyMap<string, Partial<Counts>> {
  const topics = catalog.state === 'ok' ? topicsById(catalog.data) : new Map<string, { courseId: string }>();
  const known = typeof mastery === 'object' && Array.isArray(mastery?.items);
  const strong = new Set(known ? mastery.items.filter((t) => t.mastery >= STRONG).map((t) => t.topicId) : []);
  const counts = new Map<string, Counts>();
  for (const [id, { courseId }] of topics) {
    const { done, total } = counts.get(courseId) ?? { done: 0, total: 0 };
    counts.set(courseId, { done: done + Number(strong.has(id)), total: total + 1 });
  }
  return known ? counts : new Map([...counts].map(([id, { total }]) => [id, { total }]));
}

function Finished({ finished, all, locale }: Extract<Active, { finished: unknown }> & { locale: Locale }) {
  const m = dashboardMessages(locale);
  return (
    <section className="qm-card" aria-labelledby="qm-finished">
      <h2 id="qm-finished">{finished.title}</h2>
      <p>{all ? m.allDone : activeMessages(locale).finished}</p>
      <p className="qm-actions">
        <a className="qm-button" href={all ? `/${locale}/exams` : coursesHref(locale)}>
          {all ? m.toExams : m.toCourses}
        </a>
      </p>
      <a className="qm-active-link" href={courseHref(locale, finished.courseId)}>
        {pathMessages(locale).allLessons}
      </a>
    </section>
  );
}

function Choose({ failed, note, courses, locale }: { failed: boolean; note: string | undefined; courses: Courses; locale: Locale }) {
  const m = pathMessages(locale);
  return (
    <section className="qm-card qm-active-choose" aria-labelledby="qm-choose">
      {note ? <p>{note}</p> : null}
      <h2 id="qm-choose">{failed ? m.failed : courses.length === 0 ? m.noCourses : m.choose}</h2>
      {courses.length > 0 ? (
        <ul role="list">
          {courses.map((c) => (
            <li key={c.courseId}>
              <a className="qm-button qm-button-secondary" href={courseHref(locale, c.courseId)}>
                {c.title}
              </a>
            </li>
          ))}
        </ul>
      ) : failed ? (
        <a className="qm-button qm-button-secondary" href={coursesHref(locale)}>
          {m.toCourses}
        </a>
      ) : null}
    </section>
  );
}

type Strong = ReturnType<typeof strongTopics> | undefined;

function Cards({ courses, more, strong, locale }: { courses: readonly ActiveCourse[]; more: number; strong: Strong; locale: Locale }) {
  const m = activeMessages(locale);
  // One at a time: the path has a fixed ID.
  const [open, setOpen] = useState<string>();
  const list = useRef<HTMLUListElement>(null);
  // The path that closes can stand above the one that opens, and take it off the screen.
  useEffect(() => {
    if (open !== undefined) list.current?.querySelector('details[open] > summary')?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  return (
    <>
      <ul role="list" className="qm-active-list" data-count={courses.length} aria-label={m.label} ref={list}>
        {courses.map((course, i) => (
          <Card
            key={course.courseId}
            course={course}
            strong={strong?.get(course.courseId)}
            first={i === 0}
            wide={courses.length === 1}
            open={open === course.courseId}
            onToggle={(now) => setOpen((last) => (now ? course.courseId : last === course.courseId ? undefined : last))}
            locale={locale}
          />
        ))}
      </ul>
      {more > 0 ? (
        <a className="qm-active-link" href={coursesHref(locale)}>
          {m.more(more)}
        </a>
      ) : null}
    </>
  );
}

interface CardProps {
  course: ActiveCourse;
  strong: Partial<Counts> | undefined;
  first: boolean;
  wide: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  locale: Locale;
}

function Card({ course: { courseId, title, counts, lastActivityAt, lessons }, strong, first, wide, open, onToggle, locale }: CardProps) {
  const m = activeMessages(locale);
  const pm = pathMessages(locale);
  const heading = useId();
  const path = typeof lessons === 'object' ? lessons : undefined;
  const next = path?.current === undefined ? undefined : findLesson(path.outline, path.current);
  const studied = lastActivityAt === undefined ? undefined : m.studied(dayText(lastActivityAt, locale));
  const fresh = studied === undefined && !counts?.done;
  return (
    <li className="qm-card" data-wide={wide && path !== undefined}>
      <div className="qm-active-main">
        <h2 id={heading}>{title}</h2>
        <div className="qm-active-counts">
          {counts && counts.total > 0 ? (
            <label>
              <progress value={counts.done} max={counts.total} />
              {m.lessons(counts.done, counts.total)}
            </label>
          ) : null}
          {/* Takes its place before the number is there, and when it does not come. */}
          {strong?.total ? <span data-wait={strong.done === undefined}>{m.strong(strong.done ?? 0, strong.total)}</span> : null}
        </div>
        <div className="qm-active-next">
          <small>{[next ? m.next : undefined, studied].filter(Boolean).join(' · ')}</small>
          {/* Beside an open path, the path says why. */}
          {next ? <strong>{next.title}</strong> : path && wide ? null : <span>{!path ? (lessons === 'loading' ? pm.loading : pm.failed) : path.done ? pm.blocked : pm.progressDown}</span>}
        </div>
        <a className={first ? 'qm-button' : 'qm-button qm-button-secondary'} href={next ? lessonHref(locale, courseId, next.lessonId) : courseHref(locale, courseId)} aria-describedby={heading}>
          {!next ? m.toCourse : fresh ? m.start : m.continue}
        </a>
      </div>
      {path && wide ? (
        <div className="qm-active-path">
          <LessonPath {...path} locale={locale} />
        </div>
      ) : path ? (
        <details open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
          <summary aria-describedby={heading}>{m.showLessons}</summary>
          {open ? (
            <div className="qm-active-path">
              <LessonPath {...path} locale={locale} />
            </div>
          ) : null}
        </details>
      ) : lessons === 'loading' && !wide ? (
        <div className="qm-active-fold" />
      ) : null}
    </li>
  );
}
