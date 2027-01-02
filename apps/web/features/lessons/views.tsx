'use client';

import type { LessonHeading } from '@qmath/render';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { pageTitle } from '../../components/shell/page-metadata';
import { useSaleMessages, useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { formulasHref } from '../formulas/formulas';
import { formulaMessages } from '../formulas/messages';
import { noteMessages } from '../notes/messages';
import { LessonSearch } from '../search/views';
import { StudyPresence } from '../study-map/presence';
import { StudyMap } from '../study-map/study-map';
import { LessonBookLinks } from './book-links';
import { artFor, CourseArt } from './course-art';
import { EarlierQuestions } from './earlier';
import { type Catalog, catalogPath, courseHref, coursesHref, findLesson, isCatalog, isLesson, isOutline, lessonHref, notesHref, outlinePath, practiceHref, tutorHref, type Loaded, type Outline } from './bundles';
import { TickIcon } from './icons';
import { lessonMessages, type LessonMessages } from './messages';
import { countDone, lessonsOf, loadCourseCounts, loadDoneLessons, type Counts, type DoneLessons } from './progress';
import { useBundle } from './use-bundle';
import { useProgress } from './use-progress';

// Markdown, KaTeX and the widget registry load only on lesson pages, after the shell has painted.
const LessonBody = dynamic(() => import('@qmath/render').then((m) => m.LessonBody), { ssr: false });
// Exercises call module APIs, so they load as their own island after the lesson has rendered (CLAUDE.md §2.10).
const LessonExercises = dynamic(() => import('../exercises/views').then((m) => m.LessonExercises), { ssr: false });
// The same for the "Mark as done" button.
const LessonDone = dynamic(() => import('./lesson-done').then((m) => m.LessonDone), { ssr: false });
// The student's note and bookmark: also module API calls, so they wait for the lesson too.
const LessonNote = dynamic(() => import('../notes/note').then((m) => m.LessonNote), { ssr: false });

/** With billing off (free launch) nothing is for sale: no Premium badge and no upgrade prompt. */
const useBilling = () => useShown('billing');

/** The server knows only the ID; the name arrives with the static bundle. */
export function useTitle(name: string | undefined) {
  useEffect(() => {
    if (name !== undefined) document.title = pageTitle(name);
  }, [name]);
}

export function Pending({ loaded, missing, m }: { loaded: Exclude<Loaded<unknown>, { state: 'ok' }>; missing: string; m: LessonMessages }) {
  const { premiumRequired } = useSaleMessages(m);
  if (loaded.state === 'loading') return <p role="status">{m.loading}</p>;
  return (
    <div role="alert" className="qm-notice">
      <p>{loaded.state === 'premium' ? premiumRequired : loaded.missing ? missing : m.loadFailed}</p>
    </div>
  );
}

/** One bar segment per lesson. The text says the same, so the bar is hidden from screen readers. */
function Meter({ counts, m }: { counts: Counts; m: LessonMessages }) {
  return (
    <>
      <progress aria-hidden="true" value={counts.done} max={counts.total} style={{ '--qm-segments': Math.min(counts.total, 30) } as CSSProperties} />
      <span>{m.lessonsDone(counts.done, counts.total)}</span>
    </>
  );
}

/** The number of lessons, from the static outline; the meter joins it when progress arrives. */
function CourseMeter({ outline, done, m }: { outline: Outline; done: DoneLessons | undefined; m: LessonMessages }) {
  const total = lessonsOf(outline).length;
  if (total === 0) return null;
  return <p className="qm-course-meter">{done ? <Meter counts={countDone(outline, done)} m={m} /> : <span>{m.lessonCount(total)}</span>}</p>;
}

export function Chapters({ outline, locale, courseId, done, current }: { outline: Outline; locale: Locale; courseId: string; done: DoneLessons | undefined; current?: string }) {
  const m = lessonMessages(locale);
  const billing = useBilling();
  return (
    <nav className="qm-chapters" aria-label={m.chapters}>
      {outline.chapters.map((chapter) => (
        <section key={chapter.chapterId} aria-labelledby={`chapter-${chapter.chapterId}`}>
          <h2 id={`chapter-${chapter.chapterId}`}>{chapter.title}</h2>
          <ol>
            {chapter.lessons.map((l) => (
              <li key={l.lessonId}>
                <a href={lessonHref(locale, courseId, l.lessonId)} aria-current={l.lessonId === current ? 'page' : undefined}>
                  {done?.has(l.lessonId) ? <TickIcon /> : <span className={done ? 'qm-mark qm-mark-open' : 'qm-mark'} />}
                  <span className="qm-lesson-title">{l.title}</span>
                  {done?.has(l.lessonId) ? <span className="qm-lesson-state">{m.done}</span> : null}
                </a>
                {l.premium && billing ? <span className="qm-badge"> {m.premiumBadge}</span> : null}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </nav>
  );
}

const NotesLink = ({ locale }: { locale: Locale }) => (
  <p className="qm-back">
    <a href={notesHref(locale)}>{noteMessages(locale).pageLink}</a>
  </p>
);

type CourseGroupsProps = { locale: Locale; courses: Catalog['courses']; counts: ReadonlyMap<string, Counts> | undefined; premium: boolean };

/** Started and unfinished courses come first, under their own heading. */
export function CourseGroups({ locale, courses, counts, premium }: CourseGroupsProps) {
  const m = lessonMessages(locale);
  const started = courses.filter((c) => {
    const count = counts?.get(c.courseId);
    return count !== undefined && count.done > 0 && count.done < count.total;
  });
  const rest = courses.filter((c) => !started.includes(c));
  const group = (id: string, heading: string, list: Catalog['courses']) =>
    list.length === 0 ? null : (
      <section aria-labelledby={id}>
        <h2 id={id}>
          {heading}
        </h2>
        <ul className="qm-course-list">
          {list.map((c) => {
            const count = counts?.get(c.courseId);
            return (
              <li key={c.courseId}>
                <div className="qm-course-tile">
                  <CourseArt name={artFor(c.courseId, c.title)} />
                </div>
                <h3>
                  <a href={courseHref(locale, c.courseId)}>{c.title}</a>
                </h3>
                {c.premium && premium ? <span className="qm-badge">{m.premiumBadge}</span> : null}
                {c.summary ? <p>{c.summary}</p> : null}
                {count && count.total > 0 ? (
                  <p className="qm-course-meter">
                    <Meter counts={count} m={m} />
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    );
  return (
    <>
      {group('courses-started', m.continueHeading, started)}
      {group('courses-all', m.allCourses, rest)}
    </>
  );
}

export function CourseCatalog({ locale }: { locale: Locale }) {
  const m = lessonMessages(locale);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const [counts] = useProgress(locale, loadCourseCounts);
  const billing = useBilling();
  return (
    <>
      <h1>{m.coursesHeading}</h1>
      <NotesLink locale={locale} />
      <LessonSearch locale={locale} courseTitles={new Map(catalog.state === 'ok' ? catalog.data.courses.map((c) => [c.courseId, c.title]) : [])} />
      {catalog.state !== 'ok' ? (
        <Pending loaded={catalog} missing={m.noCourses} m={m} />
      ) : catalog.data.courses.length === 0 ? (
        <p className="qm-card">{m.noCourses}</p>
      ) : (
        <CourseGroups locale={locale} courses={catalog.data.courses} counts={counts} premium={billing} />
      )}
    </>
  );
}

export function CourseOutlineView({ locale, courseId, studyMap = false }: { locale: Locale; courseId: string; studyMap?: boolean }) {
  const m = lessonMessages(locale);
  const outline = useBundle(outlinePath(locale, courseId), isOutline);
  const [done] = useProgress(courseId, loadDoneLessons);
  const empty = outline.state === 'ok' && lessonsOf(outline.data).length === 0;
  const practice = useShown('adaptive') && !empty;
  useTitle(outline.state === 'ok' ? outline.data.title : undefined);
  return (
    <>
      <p className="qm-back">
        <a href={coursesHref(locale)}>{m.backToCourses}</a>
      </p>
      {outline.state !== 'ok' ? (
        <Pending loaded={outline} missing={m.courseNotFound} m={m} />
      ) : (
        <div className="qm-course">
          <h1>{outline.data.title}</h1>
          <CourseMeter outline={outline.data} done={done} m={m} />
          {practice || outline.data.formulas ? (
            <p className="qm-actions">
              {practice ? (
                <a className="qm-button qm-button-secondary" href={practiceHref(locale, courseId)}>
                  {m.practise}
                </a>
              ) : null}
              {outline.data.formulas ? (
                <a className="qm-button qm-button-secondary" href={formulasHref(locale, courseId)}>
                  {formulaMessages(locale).heading}
                </a>
              ) : null}
            </p>
          ) : null}
          <NotesLink locale={locale} />
          {empty ? (
            <>
              <p>{m.courseEmpty}</p>
              <p className="qm-actions">
                <a className="qm-button" href={coursesHref(locale)}>
                  {m.otherCourses}
                </a>
              </p>
            </>
          ) : (
            <>
              {studyMap ? <StudyMap locale={locale} courseId={courseId} /> : null}
              <Chapters outline={outline.data} locale={locale} courseId={courseId} done={done} />
            </>
          )}
        </div>
      )}
    </>
  );
}

function partOf(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return '';
  }
}

type Place = { top: number; bottom: number };

const lessonBody = () => document.querySelector('.qm-lesson-body');
/** Where each paragraph, heading and widget (or its loading text) is, from the start of the text. The last place is all that follows the text. */
function measure(): Place[] {
  const body = lessonBody();
  if (!body) return [];
  const text = body.getBoundingClientRect();
  const blocks = body.querySelectorAll('.qm-lesson-body > div:not([class]) > *, .qm-lesson-body > [class], .qm-lesson-body > [role]');
  const places = [...blocks].map((b) => b.getBoundingClientRect()).map((r) => ({ top: r.top - text.top, bottom: r.bottom - text.top }));
  return [...places, { top: Math.round(text.height), bottom: Infinity }];
}

/** Widgets load late and push the text down. Chrome and Firefox then keep what the student sees in its place, Safari does not. */
const browserKeepsPlace = () => [document.documentElement, document.body].every((e) => window.getComputedStyle(e).getPropertyValue('overflow-anchor') === 'auto');

/**
 * Scrolls by as much as the first block in view has moved. It counts from the present scroll position, so a student who has
 * moved on stays there.
 */
function keepPlace(before: Place[]): Place[] {
  const now = measure();
  const start = -(lessonBody()?.getBoundingClientRect().top ?? 0);
  const seen = before.findIndex((p) => p.bottom > start);
  const [from, to] = [before[seen], now[seen]];
  if (from && to && to.top !== from.top) window.scrollBy(0, to.top - from.top);
  return now;
}

/**
 * Links to the headings of a longer lesson, open where there is room. It mounts together with the text, long after the browser
 * looked for the part of the address after `#`, so it goes there itself. After that the browser does it: a heading that can
 * hold the focus gets it on a jump. There is no smooth scrolling, so nothing moves for reduced motion.
 * `onShown` hears `true` once the text is on the page, also for a lesson without a list.
 */
export function LessonContents({ headings, label, onShown }: { headings: readonly LessonHeading[]; label: string; onShown?: (shown: true) => void }) {
  const nav = useRef<HTMLElement>(null);
  // The height of the text when the student left a part of the address.
  const left = useRef(new Map<string, number | undefined>());
  const [open] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 40rem)').matches);
  useEffect(() => onShown?.(true), [onShown]);
  useEffect(() => {
    const part = partOf(window.location.hash);
    for (const { id } of headings) {
      const heading = document.getElementById(id);
      if (!heading) continue;
      heading.tabIndex = -1;
      if (id !== part) continue;
      heading.scrollIntoView();
      heading.focus({ preventScroll: true });
    }
    const text = lessonBody();
    if (!text) return;
    let places = measure();
    let width = text.clientWidth;
    const observer = new window.ResizeObserver(() => {
      // Another width breaks every line anew.
      places = text.clientWidth !== width || browserKeepsPlace() ? measure() : keepPlace(places);
      width = text.clientWidth;
    });
    observer.observe(text);
    const onHashChange = (event: HashChangeEvent) => {
      const part = partOf(window.location.hash);
      left.current.set(partOf(new URL(event.oldURL).hash), places.at(-1)?.top);
      places = measure();
      const heading = headings.some((h) => h.id === part) ? document.getElementById(part) : null;
      // For Back and Forward a browser goes to the heading or to the old scroll position, which is wrong once the text has
      // another height. At the heading already, this does not move the page.
      if (left.current.has(part) && left.current.get(part) !== places.at(-1)?.top) heading?.scrollIntoView();
      // The focus can stay on the heading that the student left. It goes to the heading of the address, or back to the link.
      const { activeElement } = document;
      const link = nav.current?.querySelector<HTMLElement>(`a[href="#${activeElement?.id}"]`);
      if (!link && !nav.current?.contains(activeElement)) return;
      (heading ?? link)?.focus({ preventScroll: true });
      // In a folded list the link is hidden and does not take the focus.
      if (!heading && link && document.activeElement !== link) nav.current?.querySelector('summary')?.focus({ preventScroll: true });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      observer.disconnect();
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [headings]);
  if (headings.length < 3) return null;
  return (
    <nav ref={nav} className="qm-contents" aria-label={label}>
      <details open={open}>
        <summary>{label}</summary>
        <ul>
          {headings.map((h) => (
            <li key={h.id}>
              <a href={`#${h.id}`}>
                <span dangerouslySetInnerHTML={{ __html: h.html }} />
              </a>
            </li>
          ))}
        </ul>
      </details>
    </nav>
  );
}

export function LessonView({ locale, courseId, lessonId, studyMap = false }: { locale: Locale; courseId: string; lessonId: string; studyMap?: boolean }) {
  const m = lessonMessages(locale);
  const outline = useBundle(outlinePath(locale, courseId), isOutline);
  const entry = outline.state === 'ok' ? findLesson(outline.data, lessonId) : undefined;
  const lesson = useBundle(entry?.bundlePath, isLesson);
  useTitle(entry?.title);
  // Progress is asked for only once the lesson itself has loaded or failed (CLAUDE.md §2.10).
  const [done, setDone] = useProgress(lesson.state === 'loading' ? undefined : courseId, loadDoneLessons);
  const tutor = useShown('tutor');
  const [shown, setShown] = useState(false);
  const back = (
    <p className="qm-back">
      <a href={courseHref(locale, courseId)}>{m.backToCourse}</a>
    </p>
  );
  if (outline.state !== 'ok') {
    return (
      <>
        {back}
        <Pending loaded={outline} missing={m.courseNotFound} m={m} />
      </>
    );
  }
  if (entry?.bundlePath === undefined) {
    return (
      <>
        {back}
        <div role="alert" className="qm-notice">
          <p>{m.notFound}</p>
        </div>
      </>
    );
  }
  const lessons = lessonsOf(outline.data);
  const next = lessons[lessons.indexOf(entry) + 1];
  return (
    <div className="qm-lesson">
      <article className="qm-panel">
        {back}
        {lesson.state !== 'ok' ? (
          <>
            <h1>{entry.title}</h1>
            <Pending loaded={lesson} missing={m.notFound} m={m} />
          </>
        ) : (
          <>
            <h1>{lesson.data.title}</h1>
            <LessonBody markdown={lesson.data.body} widgets={lesson.data.widgets ?? []} locale={locale} contents={(headings) => <LessonContents headings={headings} label={m.contents} onShown={setShown} />} />
            <LessonExercises locale={locale} lessonId={lesson.data.lessonId} />
            {studyMap ? <StudyPresence courseId={courseId} /> : null}
            {tutor ? (
              <p>
                <a href={tutorHref(locale, lesson.data.lessonId, lesson.data.version)}>{m.askTutor}</a>
              </p>
            ) : null}
            {shown ? <EarlierQuestions locale={locale} outline={outline.data} lessonId={lessonId} /> : null}
          </>
        )}
        <div className="qm-lesson-end">
          {lesson.state === 'ok' && done ? (
            <LessonDone
              locale={locale}
              lessonId={lessonId}
              done={done.has(lessonId)}
              counts={countDone(outline.data, done)}
              onDone={() => setDone((d) => new Set(d).add(lessonId))}
            />
          ) : null}
          {next ? (
            <a className="qm-button qm-button-secondary" href={lessonHref(locale, courseId, next.lessonId)}>
              {m.nextLesson(next.title)}
            </a>
          ) : null}
        </div>
        {/* Below the end of the lesson, so that nothing the student reads or presses moves when it comes. */}
        {lesson.state === 'ok' && shown ? (
          <Contained fallback={null}>
            <LessonNote locale={locale} lessonId={lessonId} />
          </Contained>
        ) : null}
        {lesson.state === 'ok' && shown ? (
          <Contained fallback={null}>
            <LessonBookLinks locale={locale} courseId={courseId} lessonId={lessonId} />
          </Contained>
        ) : null}
      </article>
      <aside className="qm-card" aria-labelledby="qm-lesson-course">
        <p id="qm-lesson-course">{outline.data.title}</p>
        <CourseMeter outline={outline.data} done={done} m={m} />
        <Chapters outline={outline.data} locale={locale} courseId={courseId} done={done} current={lessonId} />
      </aside>
    </div>
  );
}
