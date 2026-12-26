'use client';

import dynamic from 'next/dynamic';
import { Fragment, useState } from 'react';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { lessonHref } from '../lessons/bundles';
import { lessonMessages } from '../lessons/messages';
import { useBundle } from '../lessons/use-bundle';
import { searchMessages } from './messages';
import { findLessons, isSearchFile, searchPath, type SearchLesson } from './search';

// KaTeX loads only when a heading is shown.
const Markdown = dynamic(() => import('../exams/stem').then((m) => m.Markdown), { ssr: false });

export function SearchResults({ locale, lessons, courseTitles }: { locale: Locale; lessons: readonly SearchLesson[]; courseTitles: ReadonlyMap<string, string> }) {
  const m = searchMessages(locale);
  const billing = useShown('billing');
  return (
    <ul aria-label={m.results} className="qm-search-results">
      {lessons.map((l) => (
        <li key={l.lessonId} className="qm-card">
          <a href={lessonHref(locale, l.courseId, l.lessonId)}>{l.title}</a>
          {l.premium && billing ? <span className="qm-badge"> {lessonMessages(locale).premiumBadge}</span> : null}
          {courseTitles.has(l.courseId) ? <p>{courseTitles.get(l.courseId)}</p> : null}
          {l.topics.length > 0 ? (
            <p>
              {m.topics} {l.topics.join(', ')}
            </p>
          ) : null}
          {l.headings.length > 0 ? (
            <p>
              {m.headings}{' '}
              {l.headings.map((h, i) => (
                <Fragment key={i}>
                  {i > 0 ? ' · ' : null}
                  <Markdown text={h} inline />
                </Fragment>
              ))}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Filters the static search file in the browser, so it works with every backend down. Without the file there is no search. */
export function LessonSearch({ locale, courseTitles }: { locale: Locale; courseTitles: ReadonlyMap<string, string> }) {
  const m = searchMessages(locale);
  const file = useBundle(searchPath(locale), isSearchFile);
  const [query, setQuery] = useState('');
  if (file.state !== 'ok') return null;
  const searching = query.trim() !== '';
  const found = searching ? findLessons(file.data.lessons, query) : [];
  return (
    <div role="search" className="qm-search">
      <label>
        {m.label}
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </label>
      <p role="status">{searching ? m.found(found.length) : null}</p>
      {found.length > 0 ? <SearchResults locale={locale} lessons={found} courseTitles={courseTitles} /> : null}
    </div>
  );
}
