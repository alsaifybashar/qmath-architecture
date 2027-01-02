'use client';

import { PageTop } from '../../components/shell/page-top';
import type { Locale } from '../../i18n/config';
import { INDEX_PATH, SUBJECTS, bookHref, isIndex, libraryHref, sectionHref, type BookEntry, type Subject } from './books';
import { BookSearch } from './book-search';
import { COMING } from './coming-soon';
import { Cover } from './cover';
import { useReading, type Reading } from './marks/continue';
import { libraryMessages } from './messages';
import { AboutBook, Pending, Sections, useTitle } from './parts';
import { useBook, useBookFile } from './use-book-file';

const bySubject = (a: { subject: Subject }, b: { subject: Subject }) => SUBJECTS.indexOf(a.subject) - SUBJECTS.indexOf(b.subject);

/** One card of the same size for each book, with its drawing and title: those that can be read first. A book that the student has begun opens where they were. */
function Shelf({ books, read, locale }: { books: BookEntry[]; read: Reading[] | undefined; locale: Locale }) {
  const m = libraryMessages(locale);
  const coming = COMING.filter((c) => !books.some((b) => b.id === c.id)).sort(bySubject);
  const hrefOf = (book: BookEntry) => {
    const section = read?.find((r) => r.book.id === book.id)?.section;
    return section ? sectionHref(locale, book.id, section.id) : bookHref(locale, book.id);
  };
  return (
    <ul className="qm-book-shelf">
      {[...books].sort(bySubject).map((b) => (
        <li key={b.id}>
          <a href={hrefOf(b)}>
            <Cover subject={b.subject} />
            <b lang={b.lang}>{b.title}</b>
          </a>
        </li>
      ))}
      {coming.map((b) => (
        <li key={b.id}>
          <div className="qm-book-soon">
            <Cover subject={b.subject} art={b.art} />
            <b lang="en">{b.title}</b>
            <span className="qm-book-hidden">{m.comingSoon}</span>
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
      <h1 className="qm-book-hidden">{m.heading}</h1>
      {index.state !== 'ok' ? (
        <Pending loaded={index} missing={m.noBooks} locale={locale} />
      ) : books.length === 0 ? (
        <p className="qm-card">{m.noBooks}</p>
      ) : (
        <>
          <div className="qm-book-top">
            <BookSearch books={books} locale={locale} />
          </div>
          <Shelf books={books} read={read} locale={locale} />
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
