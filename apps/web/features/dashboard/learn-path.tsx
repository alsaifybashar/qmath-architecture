import { Pip } from '../../components/mascot/pip';
import { LessonPath } from '../../components/path/lesson-path';
import { pathMessages } from '../../components/path/messages';
import type { Locale } from '../../i18n/config';
import { courseHref, coursesHref, type Catalog, type Loaded } from '../lessons/bundles';
import type { Courses, Path } from './learning';

/** The first block of the dashboard. It needs only the static catalogue; without the progress it shows the lessons unmarked. */
export function LearnPath({ path, catalog, locale }: { path: Exclude<Path, 'signedOut'> | undefined; catalog: Loaded<Catalog>; locale: Locale }) {
  if (!path) {
    return (
      <div className="qm-path qm-path-wait">
        <p className="qm-path-banner">{pathMessages(locale).loading}</p>
      </div>
    );
  }
  return typeof path === 'object' ? <LessonPath {...path} locale={locale} /> : <Choose path={path} courses={catalog.state === 'ok' ? catalog.data.courses : []} locale={locale} />;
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
