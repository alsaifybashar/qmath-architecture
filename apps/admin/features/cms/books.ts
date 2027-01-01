// Only for the server: the build puts these files of the web app into the admin's server code, so no page has to fetch them.
import type { AdminComponents } from '@qmath/contracts/api';
import index from '../../../web/public/content/books/index.json';

export type BookSection = AdminComponents['schemas']['BookSection'];
/** docs/plans/library/format.md, as far as the topic form needs it. */
interface Book {
  id: string;
  edition: string;
  lang: string;
  title: string;
  chapters: { number: string; title: string; sections: { id: string; number: string; title: string }[] }[];
}
interface SearchFile {
  entries: { text: string; sectionId: string }[];
}
export interface FoundSection extends BookSection {
  /** The book and the chapter. */
  place: string;
  lang: string;
  /** The headings and index terms that hold the words, when the title does not. */
  terms: string[];
}

const SHOWN = 20;
const SHOWN_TERMS = 3;

const books: Book[] = await Promise.all(
  index.books.map(async ({ id, edition }) => ((await import(`../../../web/public/content/books/${id}/${edition}/book.json`)) as { default: Book }).default),
);

/** A section without a number has its chapter before it, as most chapters have an "Introduction". The links of the web app show the same title. */
const numbered = ({ number, title }: { number: string; title: string }) => `${number} ${title}`.trim();

export const bookSections: readonly Omit<FoundSection, 'terms'>[] = books.flatMap((b) =>
  b.chapters.flatMap((c) => c.sections.map((s) => ({ bookId: b.id, sectionId: s.id, title: s.number === '' ? `${numbered(c)}: ${s.title}` : numbered(s), place: `${b.title}: ${numbered(c)}`, lang: b.lang }))),
);

export const findSection = (bookId: string, sectionId: string) => bookSections.find((s) => s.bookId === bookId && s.sectionId === sectionId);

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The sections with every word of `query` in the title, or in one heading or index term; those found by their title first. */
export async function searchSections(query: string): Promise<FoundSection[]> {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hit = (text: string) => words.every((w) => fold(text).includes(w));
  const terms = new Map<string, Set<string>>();
  for (const { id, edition } of books) {
    const { entries } = ((await import(`../../../web/public/content/books/${id}/${edition}/search.json`)) as { default: SearchFile }).default;
    for (const e of entries) {
      if (!hit(e.text)) continue;
      const key = `${id}/${e.sectionId}`;
      terms.set(key, (terms.get(key) ?? new Set()).add(e.text));
    }
  }
  const byTitle = bookSections.filter((s) => hit(s.title)).map((s) => ({ ...s, terms: [] }));
  const byTerm = bookSections.flatMap((s) => {
    const found = hit(s.title) ? undefined : terms.get(`${s.bookId}/${s.sectionId}`);
    return found ? [{ ...s, terms: [...found].slice(0, SHOWN_TERMS) }] : [];
  });
  return [...byTitle, ...byTerm].slice(0, SHOWN);
}
