import { fold } from '../search/search';
import type { BookEntry, SearchEntry } from './books';

export interface Hit extends SearchEntry {
  book: BookEntry;
  /** The title of the section that a term or a heading inside a section stands in. */
  section: string | undefined;
}

const PLURALS: [RegExp, string][] = [
  [/ices$/, 'ix'],
  [/ices$/, 'ex'],
  [/[ie]x$/, 'ices'],
  [/(?<=[sx])es$/, 'is'],
  [/(?<=[sx])is$/, 'es'],
  [/ies$/, 'y'],
  [/(?<=[^aeiou])y$/, 'ies'],
  [/(?<=[^isu])s$/, ''],
];
/** The word in its other number: matrix for matrices, bases for basis. What is no word is not in the books either. Short words have none. */
const othersOf = (word: string) => (word.length < 4 ? [] : PLURALS.filter(([end]) => end.test(word)).map(([end, other]) => word.replace(end, other)));
/** Whether a word of the text ends in `end`: "lines" finds "line", but not "linear". */
const endsWord = (text: string, end: string) => text.split(/[^\p{L}\p{N}]+/u).some((word) => word.endsWith(end));

/** The entries that hold every word of the query, in the singular or the plural, headings before index terms, in the order of the books. What is exactly the query comes first. */
export function findInBooks(books: readonly { book: BookEntry; entries: readonly SearchEntry[] }[], query: string): Hit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const wanted = words.map((word) => ({ word, others: othersOf(word) }));
  const hits = books.flatMap(({ book, entries }) => {
    const titles = new Map(entries.filter((e) => e.kind === 'heading' && e.anchor === undefined).map((e) => [e.sectionId, e.text]));
    return entries
      .filter((e) => {
        const text = fold(e.text);
        return wanted.every(({ word, others }) => text.includes(word) || others.some((other) => endsWord(text, other)));
      })
      .map((e) => ({ ...e, book, section: e.anchor === undefined && e.kind === 'heading' ? undefined : titles.get(e.sectionId) }));
  });
  const rank = (h: Hit) => (fold(h.text).split(/\s+/).join(' ') === words.join(' ') ? 0 : 2) + (h.kind === 'heading' ? 0 : 1);
  return hits.sort((a, b) => rank(a) - rank(b));
}
