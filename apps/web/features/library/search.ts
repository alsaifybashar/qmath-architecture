import { fold } from '../search/search';
import type { BookEntry, SearchEntry } from './books';

export interface Hit extends SearchEntry {
  book: BookEntry;
  /** The title of the section that a term or a heading inside a section stands in. */
  section: string | undefined;
}

/** The entries that hold every word of the query, headings before index terms, in the order of the books. */
export function findInBooks(books: readonly { book: BookEntry; entries: readonly SearchEntry[] }[], query: string): Hit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits = books.flatMap(({ book, entries }) => {
    const titles = new Map(entries.filter((e) => e.kind === 'heading' && e.anchor === undefined).map((e) => [e.sectionId, e.text]));
    return entries
      .filter((e) => {
        const text = fold(e.text);
        return words.every((w) => text.includes(w));
      })
      .map((e) => ({ ...e, book, section: e.anchor === undefined && e.kind === 'heading' ? undefined : titles.get(e.sectionId) }));
  });
  return [...hits.filter((h) => h.kind === 'heading'), ...hits.filter((h) => h.kind === 'term')];
}
