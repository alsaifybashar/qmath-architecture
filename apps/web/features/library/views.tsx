'use client';

import { useEffect, useRef, useState } from 'react';
import { PageTop } from '../../components/shell/page-top';
import type { Locale } from '../../i18n/config';
import { INDEX_PATH, SUBJECTS, bookHref, isIndex, isSearch, libraryHref, loadBookFile, searchPath, sectionHref, type BookEntry, type Loaded, type SearchEntry } from './books';
import { Cover } from './cover';
import { ContinueReading } from './marks/continue';
import { libraryMessages } from './messages';
import { AboutBook, Pending, Sections, useTitle } from './parts';
import { findInBooks } from './search';
import { useBook, useBookFile } from './use-book-file';

const SHOWN = 20;

function Shelf({ books, locale }: { books: BookEntry[]; locale: Locale }) {
  const m = libraryMessages(locale);
  return (
    <ul className="qm-book-shelf">
      {books.map((b) => (
        <li key={b.id}>
          <a href={bookHref(locale, b.id)}>
            <Cover subject={b.subject} />
            <b lang={b.lang}>{b.title}</b>
            <span>{b.authors.join(', ')}</span>
            <span>{m.inLanguage(b.lang)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

const queryOf = () => new URLSearchParams(window.location.search).get('q') ?? '';

/** Searches the static files in the browser. They load when the student goes to the field. Mounted only in the browser, so it can read the address. */
function BookSearch({ books, locale }: { books: BookEntry[]; locale: Locale }) {
  const m = libraryMessages(locale);
  const [query, setQuery] = useState(queryOf);
  const [wanted, setWanted] = useState(query !== '');
  // By the ID of the book. Each file counts as soon as it is there: one that hangs does not hold up the others.
  const [files, setFiles] = useState<Record<string, Loaded<{ entries: SearchEntry[] }>>>({});
  useEffect(() => {
    if (!wanted) return;
    for (const book of books) void loadBookFile(searchPath(book), isSearch).then((file) => setFiles((all) => ({ ...all, [book.id]: file })));
  }, [wanted, books]);
  // In the address, so that Back from a section shows the results again. Next.js writes it a second time, outside our reach, and Safari throws after
  // 100 writes in 30 seconds. So not with every key, and at most once a second.
  const written = useRef(-Infinity);
  const write = () => {
    const url = new URL(window.location.href);
    if (query.trim() === '') url.searchParams.delete('q');
    else url.searchParams.set('q', query);
    if (url.href === window.location.href) return;
    written.current = performance.now();
    window.history.replaceState(null, '', url);
  };
  useEffect(() => {
    const timer = setTimeout(write, Math.max(400, written.current + 1000 - performance.now()));
    window.addEventListener('pagehide', write);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', write);
    };
  }, [query]);
  const searching = query.trim() !== '';
  const found = books.flatMap((book) => {
    const file = files[book.id];
    return file?.state === 'ok' ? [{ book, entries: file.data.entries }] : [];
  });
  const hits = searching ? findInBooks(found, query) : [];
  const pending = books.some((b) => files[b.id] === undefined);
  const failed = books.some((b) => files[b.id]?.state === 'error');
  const says = [hits.length > 0 || (!pending && !failed) ? m.found(hits.length, SHOWN) : null, failed ? m.searchFailed : null, pending ? m.loading : null];
  return (
    <div role="search" className={searching ? 'qm-book-search qm-searching' : 'qm-book-search'}>
      <label>
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M11 4a7 7 0 1 0 .1 0ZM16 16l5 5" />
        </svg>
        <input type="search" value={query} onFocus={() => setWanted(true)} onChange={(e) => setQuery(e.target.value)} autoComplete="off" placeholder={m.search} aria-label={m.search} aria-describedby="qm-book-search-hint" />
      </label>
      <div className="qm-book-results">
        <p id="qm-book-search-hint">{m.searchHint}</p>
        <p role="status">{searching ? says.filter(Boolean).join(' ') : null}</p>
        {hits.length > 0 ? (
          <ul aria-label={m.results} onClickCapture={write}>
            {hits.slice(0, SHOWN).map((h, i) => (
              <li key={i}>
                <a href={sectionHref(locale, h.book.id, h.sectionId, h.anchor)} lang={h.book.lang}>
                  {h.text}
                </a>
                <span>
                  {h.kind === 'term' ? `${m.term} · ` : null}
                  <span lang={h.book.lang}>{[h.section, h.book.title].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export function LibraryView({ locale, owner }: { locale: Locale; owner?: string | undefined }) {
  const m = libraryMessages(locale);
  const index = useBookFile(INDEX_PATH, isIndex);
  const books = index.state === 'ok' ? index.data.books : [];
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
                <ContinueReading books={books} owner={owner} locale={locale} />
              </div>
            )}
            <BookSearch books={books} locale={locale} />
          </div>
          <div className="qm-book-subjects">
            {SUBJECTS.map((subject) => ({ subject, shelf: books.filter((b) => b.subject === subject) })).map(({ subject, shelf }) =>
              shelf.length === 0 ? null : (
                <section key={subject} aria-labelledby={`subject-${subject}`}>
                  <h2 id={`subject-${subject}`}>{m.subjects[subject]}</h2>
                  <Shelf books={shelf} locale={locale} />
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
