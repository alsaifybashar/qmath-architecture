'use client';

import dynamic from 'next/dynamic';
import { isAvailable } from '../../components/shell/client-config';
import { useModuleStatuses } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { catalogPath, findLesson, isCatalog, isLesson, isOutline, outlinePath, tutorHref, type Loaded } from './bundles';
import { lessonMessages, type LessonMessages } from './messages';
import { useBundle } from './use-bundle';

// Markdown, KaTeX and the widget registry load only on lesson pages, after the shell has painted.
const LessonBody = dynamic(() => import('@qmath/render').then((m) => m.LessonBody), { ssr: false });
// Exercises call module APIs, so they load as their own island after the lesson has rendered (CLAUDE.md §2.10).
const LessonExercises = dynamic(() => import('../exercises/views').then((m) => m.LessonExercises), { ssr: false });

const coursesHref = (locale: Locale) => `/${locale}/courses`;
const courseHref = (locale: Locale, courseId: string) => `${coursesHref(locale)}/${encodeURIComponent(courseId)}`;

/** With billing off (free launch) nothing is for sale: no Premium badge and no upgrade prompt. */
const useBilling = () => isAvailable(useModuleStatuses(), 'billing');

function Pending({ loaded, m }: { loaded: Exclude<Loaded<unknown>, { state: 'ok' }>; m: LessonMessages }) {
  const billing = useBilling();
  if (loaded.state === 'loading') return <p role="status">{m.loading}</p>;
  return (
    <div role="alert" className="qm-notice">
      <p>{loaded.state !== 'premium' ? m.loadFailed : billing ? m.premiumRequired : m.unavailable}</p>
    </div>
  );
}

export function CourseCatalog({ locale }: { locale: Locale }) {
  const m = lessonMessages(locale);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const billing = useBilling();
  return (
    <>
      <h1>{m.coursesHeading}</h1>
      {catalog.state !== 'ok' ? (
        <Pending loaded={catalog} m={m} />
      ) : catalog.data.courses.length === 0 ? (
        <p>{m.noCourses}</p>
      ) : (
        <ul className="qm-course-list">
          {catalog.data.courses.map((c) => (
            <li key={c.courseId}>
              <a href={courseHref(locale, c.courseId)}>{c.title}</a>
              {c.premium && billing ? <span className="qm-badge"> {m.premiumBadge}</span> : null}
              {c.summary ? <p>{c.summary}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function CourseOutlineView({ locale, courseId }: { locale: Locale; courseId: string }) {
  const m = lessonMessages(locale);
  const outline = useBundle(outlinePath(locale, courseId), isOutline);
  const billing = useBilling();
  return (
    <>
      <p>
        <a href={coursesHref(locale)}>{m.backToCourses}</a>
      </p>
      {outline.state !== 'ok' ? (
        <Pending loaded={outline} m={m} />
      ) : (
        <>
          <h1>{outline.data.title}</h1>
          <nav aria-label={m.chapters}>
            {outline.data.chapters.map((chapter) => (
              <section key={chapter.chapterId} aria-labelledby={`chapter-${chapter.chapterId}`}>
                <h2 id={`chapter-${chapter.chapterId}`}>{chapter.title}</h2>
                <ol>
                  {chapter.lessons.map((l) => (
                    <li key={l.lessonId}>
                      <a href={`${courseHref(locale, courseId)}/lessons/${encodeURIComponent(l.lessonId)}`}>{l.title}</a>
                      {l.premium && billing ? <span className="qm-badge"> {m.premiumBadge}</span> : null}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </nav>
        </>
      )}
    </>
  );
}

export function LessonView({ locale, courseId, lessonId }: { locale: Locale; courseId: string; lessonId: string }) {
  const m = lessonMessages(locale);
  const outline = useBundle(outlinePath(locale, courseId), isOutline);
  const entry = outline.state === 'ok' ? findLesson(outline.data, lessonId) : undefined;
  const lesson = useBundle(entry?.bundlePath, isLesson);
  const tutor = isAvailable(useModuleStatuses(), 'tutor');
  const back = (
    <p>
      <a href={courseHref(locale, courseId)}>{m.backToCourse}</a>
    </p>
  );
  if (outline.state !== 'ok') {
    return (
      <>
        {back}
        <Pending loaded={outline} m={m} />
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
  return (
    <article>
      {back}
      {lesson.state !== 'ok' ? (
        <>
          <h1>{entry.title}</h1>
          <Pending loaded={lesson} m={m} />
        </>
      ) : (
        <>
          <h1>{lesson.data.title}</h1>
          <LessonBody markdown={lesson.data.body} widgets={lesson.data.widgets ?? []} locale={locale} />
          <LessonExercises locale={locale} lessonId={lesson.data.lessonId} />
          {tutor ? (
            <p>
              <a href={tutorHref(locale, lesson.data.lessonId, lesson.data.version)}>{m.askTutor}</a>
            </p>
          ) : null}
        </>
      )}
    </article>
  );
}
