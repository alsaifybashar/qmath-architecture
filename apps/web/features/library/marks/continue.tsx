'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '../../../i18n/config';
import { bookHref, bookPath, isBook, loadBookFile, numbered, sectionHref, type BookEntry, type SectionEntry } from '../books';
import { Cover } from '../cover';
import { marksApi } from './api';
import { markMessages } from './messages';

export type Reading = { book: BookEntry; section: SectionEntry };

/**
 * The section that the student read last, in each book that they have begun. Undefined until the answers are there.
 * shortcut: one request for each book of the library; ask for a list of positions when there are more than about ten.
 */
export function useReading(books: BookEntry[], owner: string | undefined): Reading[] | undefined {
  const [read, setRead] = useState<Reading[]>();
  useEffect(() => {
    if (owner === undefined || books.length === 0) return;
    let live = true;
    void Promise.all(
      books.map(async (book) => {
        const at = await marksApi.position(owner, book.id);
        if (!at.ok || at.body.sectionId === null) return [];
        const file = await loadBookFile(bookPath(book), isBook);
        const section = file.state === 'ok' ? file.data.chapters.flatMap((c) => c.sections).find((s) => s.id === at.body.sectionId) : undefined;
        return section ? [{ book, section }] : [];
      }),
    ).then((found) => live && setRead(found.flat()));
    return () => {
      live = false;
    };
  }, [books, owner]);
  return read;
}

/** The way back into each book, or to the first one. Always one card, so that the search below it does not move. */
export function ContinueReading({ books, read, locale }: { books: BookEntry[]; read: Reading[] | undefined; locale: Locale }) {
  const m = markMessages(locale);
  if (!read) return <div className="qm-card qm-book-go" aria-hidden="true" />;
  const [first] = books;
  const cards: { book: BookEntry; section?: SectionEntry }[] = read.length > 0 || !first ? read : [{ book: first }];
  return cards.map(({ book, section }) => (
    <section key={book.id} className="qm-card qm-book-go" aria-labelledby={`go-${book.id}`}>
      <Cover subject={book.subject} />
      <div>
        <h2 id={`go-${book.id}`} lang={book.lang}>
          {book.title}
        </h2>
        {section ? (
          <p>
            {m.youAreIn} <span lang={book.lang}>{numbered(section)}</span>
          </p>
        ) : (
          <p>{book.authors.join(', ')}</p>
        )}
        <a className="qm-button" href={section ? sectionHref(locale, book.id, section.id) : bookHref(locale, book.id)} aria-describedby={`go-${book.id}`}>
          {section ? m.continueReading : m.startReading}
        </a>
      </div>
    </section>
  ));
}
