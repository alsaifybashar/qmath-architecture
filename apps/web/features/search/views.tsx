'use client';

import type * as Render from '@qmath/render';
import { Fragment, useEffect, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import { useShown } from '../../components/shell/module-status';
import '../../components/shell/pip-card.css';
import type { Locale } from '../../i18n/config';
import { lessonHref } from '../lessons/bundles';
import { lessonMessages } from '../lessons/messages';
import { useBundle } from '../lessons/use-bundle';
import { searchMessages } from './messages';
import { findLessons, isSearchFile, searchPath, type SearchLesson } from './search';

type HeadingRenderer = Pick<typeof Render, 'headingId' | 'renderHeading'>;
/** Not `next/dynamic`: that throws when the chunk cannot load, and the error page would replace the course list. */
export const loadRenderer = (): Promise<HeadingRenderer | undefined> => import('@qmath/render').catch(() => undefined);

interface ResultsProps {
  locale: Locale;
  lessons: readonly SearchLesson[];
  courseTitles: ReadonlyMap<string, string>;
  /** Undefined until its chunk has loaded, or when it cannot: headings then show as plain text, without links. */
  renderer: HeadingRenderer | undefined;
}

export function SearchResults({ locale, lessons, courseTitles, renderer }: ResultsProps) {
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
                  {renderer ? (
                    <a href={`${lessonHref(locale, l.courseId, l.lessonId)}#${renderer.headingId(h)}`}>
                      <span dangerouslySetInnerHTML={{ __html: renderer.renderHeading(h) }} />
                    </a>
                  ) : (
                    h
                  )}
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
  const [renderer, setRenderer] = useState<HeadingRenderer>();
  // Before the student types, so a connection lost after that does not matter.
  useEffect(() => {
    if (file.state === 'ok') void loadRenderer().then(setRenderer);
  }, [file.state]);
  if (file.state !== 'ok') return null;
  const searching = query.trim() !== '';
  const found = searching ? findLessons(file.data.lessons, query) : [];
  const none = searching && found.length === 0;
  return (
    <div role="search" className="qm-search">
      <label>
        {m.label}
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </label>
      <div className={none ? 'qm-card qm-pip-card' : undefined}>
        {none ? <Pip pose="thinking" size={96} /> : null}
        <p role="status">{searching ? m.found(found.length) : null}</p>
        {none ? <p>{m.tryAgain(courseTitles.size > 0)}</p> : null}
      </div>
      {found.length > 0 ? <SearchResults locale={locale} lessons={found} courseTitles={courseTitles} renderer={renderer} /> : null}
    </div>
  );
}
