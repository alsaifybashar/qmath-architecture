'use client';

import { PageTop } from '../../components/shell/page-top';
import type { Locale } from '../../i18n/config';
import { INDEX_PATH, SUBJECTS, bookHref, isIndex, libraryHref, sectionHref, type BookEntry } from './books';
import { BookSearch } from './book-search';
import { COMING, type ComingBook } from './coming-soon';
import { Cover } from './cover';
import { ContinueReading, useReading, type Reading } from './marks/continue';
import { markMessages } from './marks/messages';
import { libraryMessages } from './messages';
import { AboutBook, Pending, Sections, useTitle } from './parts';
import { useBook, useBookFile } from './use-book-file';

/** A book that the student has begun opens where they were, another one at its contents. */
function Shelf({ books, coming, read, locale }: { books: BookEntry[]; coming: ComingBook[]; read: Reading[] | undefined; locale: Locale }) {
  const m = libraryMessages(locale);
  const at = (book: BookEntry) => read?.find((r) => r.book.id === book.id)?.section;
  const hrefOf = (book: BookEntry, section = at(book)) => (section ? sectionHref(locale, book.id, section.id) : bookHref(locale, book.id));
  return (
    <ul className="qm-book-shelf">
      {books.map((b) => (
        <li key={b.id}>
          <a href={hrefOf(b)}>
            <Cover subject={b.subject} />
            <b lang={b.lang}>{b.title}</b>
            <span>{b.authors.join(', ')}</span>
            <span>{m.inLanguage(b.lang)}</span>
            {at(b) ? <span>{markMessages(locale).continueReading}</span> : null}
          </a>
        </li>
      ))}
      {coming.map((b) => (
        <li key={b.id}>
          <div className="qm-book-soon">
            <Cover subject={b.subject} art={b.art} />
            <b lang="en">{b.title}</b>
            <span>{b.authors.join(', ')}</span>
            <span>{m.inLanguage('en')}</span>
            <strong>{m.comingSoon}</strong>
          </div>
        </li>
      ))}
    </ul>
  );
}

const NO_BOOKS: BookEntry[] = [];

export function LibraryView({ locale, owner }: { locale: Locale; owner?: string | undefined }) {
  const m = libraryMessages(locale);
  const index = useBookFile(INDEX_PATH, isIndex);
  const books = index.state === 'ok' ? index.data.books : NO_BOOKS;
  const read = useReading(books, owner);
  return (
    <>
      <h1 className="qm-book-heading">{m.heading}</h1>
      {index.state !== 'ok' ? (
        <Pending loaded={index} missing={m.noBooks} locale={locale} />
      ) : books.length === 0 ? (
        <p className="qm-card">{m.noBooks}</p>
      ) : (
        <>
          <div className="qm-book-top">
            {owner === undefined ? null : (
              <div className="qm-book-continue">
                <ContinueReading books={books} read={read} locale={locale} />
              </div>
            )}
            <BookSearch books={books} locale={locale} />
          </div>
          <div className="qm-book-subjects">
            {SUBJECTS.map((subject) => ({
              subject,
              shelf: books.filter((b) => b.subject === subject),
              coming: COMING.filter((c) => c.subject === subject && !books.some((b) => b.id === c.id)),
            })).map(({ subject, shelf, coming }) =>
              shelf.length + coming.length === 0 ? null : (
                <section key={subject} aria-labelledby={`subject-${subject}`}>
                  <h2 id={`subject-${subject}`}>{m.subjects[subject]}</h2>
                  <Shelf books={shelf} coming={coming} read={read} locale={locale} />
                </section>
              ),
            )}
          </div>
        </>
      )}
    </>
  );
}

export function BookView({ locale, bookId }: { locale: Locale; bookId: string }) {
  const m = libraryMessages(locale);
  const { book } = useBook(bookId);
  useTitle(book.state === 'ok' ? book.data.title : undefined);
  const back = { href: libraryHref(locale), label: m.allBooks };
  if (book.state !== 'ok') {
    return (
      <>
        <PageTop heading={m.contents} back={back} />
        <Pending loaded={book} missing={m.bookNotFound} locale={locale} />
      </>
    );
  }
  const { title, authors, lang, chapters } = book.data;
  const sections = chapters.flatMap((c) => c.sections);
  // Not the preface or the colophon.
  const first = sections.find((s) => s.number !== '') ?? sections[0];
  return (
    <>
      <PageTop heading={title} back={back} />
      <p className="qm-book-by">
        {authors.join(', ')} · {m.inLanguage(lang)}
      </p>
      {first ? (
        <p className="qm-actions">
          <a className="qm-button" href={sectionHref(locale, bookId, first.id)}>
            {m.startReading}
          </a>
        </p>
      ) : null}
      <nav className="qm-book-chapters" aria-label={m.contents} lang={lang}>
        {chapters.map((c) => (
          <section key={c.id} className="qm-card" aria-labelledby={`chapter-${c.id}`}>
            <h2 id={`chapter-${c.id}`}>{c.number ? `${c.number}. ${c.title}` : c.title}</h2>
            <Sections book={book.data} chapter={c} locale={locale} />
          </section>
        ))}
      </nav>
      <AboutBook book={book.data} locale={locale} />
    </>
  );
}
