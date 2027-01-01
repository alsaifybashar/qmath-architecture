'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '../../../i18n/config';
import { bookPath, isBook, loadBookFile, numbered, sectionHref, type BookEntry, type SectionEntry } from '../books';
import { Cover } from '../cover';
import { marksApi } from './api';
import { markMessages } from './messages';

/**
 * The section that the student read last, in each book. Without an answer the library is as it is for a new reader.
 * shortcut: one request for each book of the library; ask for a list of positions when there are more than about ten.
 */
export function ContinueReading({ books, owner, locale }: { books: BookEntry[]; owner: string; locale: Locale }) {
  const m = markMessages(locale);
  const [read, setRead] = useState<{ book: BookEntry; section: SectionEntry }[]>();
  useEffect(() => {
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
  // Keeps the room, so that the search below does not move for a student who has read before.
  if (!read) return <div className="qm-card qm-book-go" aria-hidden="true" />;
  return read.map(({ book, section }) => (
    <section key={book.id} className="qm-card qm-book-go" aria-labelledby={`go-${book.id}`}>
      <Cover subject={book.subject} />
      <div>
        <h2 id={`go-${book.id}`} lang={book.lang}>
          {book.title}
        </h2>
        <p>
          {m.youAreIn} <span lang={book.lang}>{numbered(section)}</span>
        </p>
        <a className="qm-button" href={sectionHref(locale, book.id, section.id)} aria-describedby={`go-${book.id}`}>
          {m.continueReading}
        </a>
      </div>
    </section>
  ));
}
