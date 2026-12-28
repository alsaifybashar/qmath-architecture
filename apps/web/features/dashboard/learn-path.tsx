'use client';

import { useEffect, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import { LessonPath } from '../../components/path/lesson-path';
import { pathMessages } from '../../components/path/messages';
import type { Locale } from '../../i18n/config';
import { courseHref, coursesHref, isOutline, loadBundle, outlinePath, type Catalog, type Loaded, type Outline } from '../lessons/bundles';
import { lessonsOf, loadCourseCounts, loadDoneLessons, type Counts, type DoneLessons } from '../lessons/progress';
import { firstToOpen } from './next-step';

type Courses = readonly Pick<Catalog['courses'][number], 'courseId' | 'title'>[];
/** `choose`: several courses and none is started. */
export type Path = { outline: Outline; done: DoneLessons | undefined; current: string | undefined } | 'choose' | 'failed';

/** The path of the only course, or else of the started one used last that still has a lesson to do. */
export async function loadPath(locale: Locale, courses: Courses, load = { counts: loadCourseCounts, done: loadDoneLessons, bundle: loadBundle }): Promise<Path> {
  if (courses.length === 0) return 'choose';
  const listed = courses.map((c) => c.courseId);
  const counts = listed.length === 1 ? new Map<string, Counts>() : await load.counts(locale);
  if (counts === undefined) return 'failed';
  // The API lists the last used course first.
  const started = listed.length === 1 ? listed : [...counts.keys()].filter((id) => listed.includes(id));
  const unfinished = started.filter((id) => {
    const count = counts.get(id);
    return !count || count.total === 0 || count.done < count.total;
  });
  let shown: Path = 'choose';
  for (const courseId of unfinished.length > 0 ? unfinished : started.slice(0, 1)) {
    const [outline, done] = await Promise.all([load.bundle(outlinePath(locale, courseId), isOutline), load.done(courseId)]);
    if (outline.state !== 'ok') return 'failed';
    const lessons = lessonsOf(outline.data);
    if (lessons.length === 0) continue;
    const next = done && (await firstToOpen(lessons.filter((l) => !done.has(l.lessonId)), load.bundle));
    const path = { outline: outline.data, done, current: typeof next === 'object' ? next.lessonId : undefined };
    if (!done || path.current !== undefined) return path;
    if (shown === 'choose') shown = path;
  }
  return shown;
}

/** The first block of the dashboard. It needs only the static catalogue; without the progress it shows the lessons unmarked. */
export function LearnPath({ catalog, locale }: { catalog: Loaded<Catalog>; locale: Locale }) {
  const [path, setPath] = useState<Path>();
  const courses = catalog.state === 'ok' ? catalog.data.courses : undefined;
  useEffect(() => {
    if (!courses) return;
    let live = true;
    void loadPath(locale, courses).then((loaded) => {
      if (live) setPath(loaded);
    });
    return () => {
      live = false;
    };
  }, [courses, locale]);
  if (catalog.state !== 'ok' && catalog.state !== 'loading') return <Choose path="failed" courses={[]} locale={locale} />;
  if (!courses || !path) {
    return (
      <div className="qm-path qm-path-wait">
        <p className="qm-path-banner">{pathMessages(locale).loading}</p>
      </div>
    );
  }
  return typeof path === 'object' ? <LessonPath {...path} locale={locale} /> : <Choose path={path} courses={courses} locale={locale} />;
}

function Choose({ path, courses, locale }: { path: 'choose' | 'failed'; courses: Courses; locale: Locale }) {
  const m = pathMessages(locale);
  return (
    <section className="qm-path-choose" aria-labelledby="qm-path">
      <Pip pose={path === 'failed' ? 'sad' : 'wave'} />
      <h2 id="qm-path">{path === 'failed' ? m.failed : courses.length === 0 ? m.noCourses : m.choose}</h2>
      <ul>
        {courses.map((c) => (
          <li key={c.courseId}>
            <a className="qm-button qm-button-secondary" href={courseHref(locale, c.courseId)}>
              {c.title}
            </a>
          </li>
        ))}
        {courses.length === 0 && path === 'failed' ? (
          <li>
            <a className="qm-button qm-button-secondary" href={coursesHref(locale)}>
              {m.toCourses}
            </a>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
