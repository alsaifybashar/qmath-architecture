'use client';

import type { ContentComponents } from '@qmath/contracts/api';
import { useEffect, useId, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { isSearchFile, lessonsOfTopic, searchPath, type SearchLesson } from '../search/search';
import { catalogPath, isCatalog, loadBundle, type Catalog } from './bundles';
import { lessonMessages } from './messages';
import { useBundle } from './use-bundle';

export type BookSection = ContentComponents['schemas']['BookSection'];

/** What the links need of `index.json` and `book.json` (docs/plans/library/format.md). */
interface Index {
  books: { id: string; edition: string }[];
}
interface Book {
  lang: string;
  chapters: { number: string; title: string; sections: { id: string; number: string; title: string }[] }[];
}
const isIndex = (v: unknown): v is Index => Array.isArray((v as Partial<Index> | null)?.books);
const isBook = (v: unknown): v is Book => {
  const { chapters, lang } = (v ?? {}) as Partial<Book>;
  // `BookLinks` names the language, which throws for a code that is none.
  return /^[a-z]{2}$/.test(String(lang)) && Array.isArray(chapters) && chapters.every((c) => Array.isArray(c?.sections));
};

const BOOKS = '/content/books';
const FILE_MS = 10_000;
const load: typeof fetch = (path, init) => fetch(path, { ...init, signal: AbortSignal.timeout(FILE_MS) });

/** The sections that each book has now, by their IDs. A book that is not here is not read yet. */
type Titles = ReadonlyMap<string, ReadonlyMap<string, { title: string; lang: string }>>;

const numbered = ({ number, title }: { number: string; title: string }) => `${number} ${title}`.trim();

/** A book that does not load has no sections: the reader could not open it either. Titles are made as in `books.ts` of the admin app. */
async function loadTitles(bookIds: readonly string[]): Promise<Titles> {
  const index = await loadBundle(`${BOOKS}/index.json`, isIndex, load);
  const books = index.state === 'ok' ? index.data.books : [];
  return new Map(
    await Promise.all(
      bookIds.map(async (id) => {
        const edition = books.find((b) => b.id === id)?.edition;
        const book = edition === undefined ? undefined : await loadBundle(`${BOOKS}/${encodeURIComponent(id)}/${encodeURIComponent(edition)}/book.json`, isBook, load);
        const { chapters, lang } = book?.state === 'ok' ? book.data : { chapters: [], lang: '' };
        return [id, new Map(chapters.flatMap((c) => c.sections.map((s) => [s.id, { title: s.number === '' ? `${numbered(c)}: ${s.title}` : numbered(s), lang }] as const)))] as const;
      }),
    ),
  );
}

/** Of topics in the catalogue. */
export const sectionsOf = (topics: readonly { bookSections?: BookSection[] }[]): BookSection[] => [
  ...new Map(topics.flatMap((t) => (Array.isArray(t.bookSections) ? t.bookSections : [])).map((s) => [`${s.bookId}/${s.sectionId}`, s])).values(),
];

/** Reads the books of `sections`, once for the page, from static files only. Undefined until they are there. */
export function useTitles(sections: readonly BookSection[]): Titles | undefined {
  const [titles, setTitles] = useState<Titles>();
  // IDs hold no spaces.
  const bookIds = [...new Set(sections.map((s) => s.bookId))].sort().join(' ');
  useEffect(() => {
    if (bookIds === '') return;
    let live = true;
    void loadTitles(bookIds.split(' ')).then((found) => {
      if (live) setTitles(found);
    });
    return () => {
      live = false;
    };
  }, [bookIds]);
  return titles;
}

/**
 * Links to sections of textbooks (ADR-0067 point 11). They show at once, with the titles of the catalogue, so that nothing moves when
 * the book is read. Then a section that the book no longer has goes away.
 */
export function BookLinks({ locale, sections, titles }: { locale: Locale; sections: readonly BookSection[]; titles: Titles | undefined }) {
  const label = useId();
  const links = sections.flatMap(({ bookId, sectionId, title }) => {
    const book = titles?.get(bookId);
    const section = book ? book.get(sectionId) : { title, lang: undefined };
    return section ? [{ ...section, href: `/${locale}/library/${encodeURIComponent(bookId)}/${encodeURIComponent(sectionId)}` }] : [];
  });
  if (links.length === 0) return null;
  const lang = links[0]?.lang;
  const other = lang !== undefined && lang !== locale && links.every((l) => l.lang === lang) ? new Intl.DisplayNames(locale, { type: 'language' }).of(lang) : undefined;
  return (
    <div className="qm-book-links">
      <p id={label}>{lessonMessages(locale).readInBook(other)}</p>
      <ul aria-labelledby={label}>
        {links.map((l) => (
          <li key={l.href}>
            <a href={l.href} lang={l.lang} hrefLang={l.lang}>
              {l.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The topics of a lesson, which only the search file knows, and there by name. */
export function topicsOfLesson(catalog: Catalog, lessons: readonly SearchLesson[], courseId: string, lessonId: string) {
  const topics = catalog.courses.find((c) => c.courseId === courseId)?.topics ?? [];
  return topics.filter((t) => typeof t.title === 'string' && lessonsOfTopic(lessons, courseId, t.title, true).some((l) => l.lessonId === lessonId));
}

/** The links of the lesson's topics. Mount it once the lesson itself is shown. */
export function LessonBookLinks({ locale, courseId, lessonId }: { locale: Locale; courseId: string; lessonId: string }) {
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const search = useBundle(searchPath(locale), isSearchFile);
  const sections = catalog.state === 'ok' && search.state === 'ok' ? sectionsOf(topicsOfLesson(catalog.data, search.data.lessons, courseId, lessonId)) : [];
  return <BookLinks locale={locale} sections={sections} titles={useTitles(sections)} />;
}
