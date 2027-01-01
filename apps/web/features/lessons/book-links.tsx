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
  chapters: { sections: { id: string; number: string; title: string }[] }[];
}
const isIndex = (v: unknown): v is Index => Array.isArray((v as Partial<Index> | null)?.books);
const isBook = (v: unknown): v is Book => {
  const chapters = (v as Partial<Book> | null)?.chapters;
  return Array.isArray(chapters) && chapters.every((c) => Array.isArray(c?.sections));
};

const BOOKS = '/content/books';
const FILE_MS = 10_000;
const load: typeof fetch = (path, init) => fetch(path, { ...init, signal: AbortSignal.timeout(FILE_MS) });

/** The sections that the books have now, by `bookId/sectionId`. */
type Titles = ReadonlyMap<string, { title: string; lang: string }>;

/** A book that does not load has none: the reader could not open it either. */
async function loadTitles(bookIds: readonly string[]): Promise<Titles> {
  const index = await loadBundle(`${BOOKS}/index.json`, isIndex, load);
  const wanted = index.state === 'ok' ? index.data.books.filter((b) => bookIds.includes(b.id)) : [];
  const books = await Promise.all(
    wanted.map(async ({ id, edition }) => {
      const book = await loadBundle(`${BOOKS}/${encodeURIComponent(id)}/${encodeURIComponent(edition)}/book.json`, isBook, load);
      if (book.state !== 'ok') return [];
      return book.data.chapters.flatMap((c) => c.sections.map((s) => [`${id}/${s.id}`, { title: `${s.number} ${s.title}`.trim(), lang: book.data.lang }] as const));
    }),
  );
  return new Map(books.flat());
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
 * Links to sections of textbooks (ADR-0067 point 11). They come late and a section that its book no longer has is left out, so this
 * stands where nothing is pushed away that the student reads or presses.
 */
export function BookLinks({ locale, sections, titles }: { locale: Locale; sections: readonly BookSection[]; titles: Titles | undefined }) {
  const label = useId();
  const links = sections.flatMap(({ bookId, sectionId }) => {
    const section = titles?.get(`${bookId}/${sectionId}`);
    return section ? [{ ...section, href: `/${locale}/library/${encodeURIComponent(bookId)}/${encodeURIComponent(sectionId)}` }] : [];
  });
  if (links.length === 0) return null;
  return (
    <div className="qm-book-links">
      <p id={label}>{lessonMessages(locale).readInBook}</p>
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
