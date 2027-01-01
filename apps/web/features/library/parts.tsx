'use client';

import { useEffect } from 'react';
import { pageTitle } from '../../components/shell/page-metadata';
import type { Locale } from '../../i18n/config';
import { numbered, sectionHref, type Book, type Chapter, type Loaded, type SectionEntry } from './books';
import { libraryMessages } from './messages';

/** The server knows only the IDs; the names arrive with the files. */
export function useTitle(name: string | undefined) {
  useEffect(() => {
    if (name !== undefined) document.title = pageTitle(name);
  }, [name]);
}

export function Pending({ loaded, missing, locale }: { loaded: Exclude<Loaded<unknown>, { state: 'ok' }>; missing: string; locale: Locale }) {
  const m = libraryMessages(locale);
  if (loaded.state === 'loading') return <p role="status">{m.loading}</p>;
  return (
    <div role="alert" className="qm-notice">
      <p>{loaded.missing ? missing : m.loadFailed}</p>
    </div>
  );
}

export function Sections({ book, chapter, locale, current }: { book: Book; chapter: Chapter; locale: Locale; current?: string }) {
  return (
    <ol>
      {chapter.sections.map((s) => (
        <li key={s.id}>
          <a href={sectionHref(locale, book.id, s.id)} aria-current={s.id === current ? 'page' : undefined}>
            {numbered(s)}
          </a>
        </li>
      ))}
    </ol>
  );
}

/** Author, licence, source and changes: on every page of a book (ADR-0067 point 8). */
export function AboutBook({ book, section, locale }: { book: Book; section?: SectionEntry; locale: Locale }) {
  const m = libraryMessages(locale);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(book.source.fetchedAt));
  return (
    <details className="qm-book-about" open>
      <summary>{m.about}</summary>
      <p>
        {book.authors.join(', ')},{' '}
        <a href={section ? `${book.source.url}${section.id}.html` : book.source.url} rel="noreferrer" lang={book.lang}>
          {book.title}
        </a>
        . {m.licence}:{' '}
        <a href={book.licence.url} rel="noreferrer">
          {book.licence.name}
        </a>
        . {m.fetched(date)}
      </p>
      {book.changes.length > 0 ? (
        <>
          <p>{m.changed}</p>
          <ul>
            {book.changes.map((c) => (
              <li key={c.en}>{c[locale]}</li>
            ))}
          </ul>
        </>
      ) : null}
    </details>
  );
}
