import type { Locale } from '../../i18n/config';

// The files of docs/plans/library/format.md.
export const SUBJECTS = [
  'linear-algebra',
  'calculus',
  'differential-equations',
  'analysis',
  'numerical-analysis',
  'probability-statistics',
  'abstract-algebra',
  'physics',
  'electromagnetics',
] as const;
export type Subject = (typeof SUBJECTS)[number];

interface Licence {
  name: string;
  url: string;
}
export interface BookEntry {
  id: string;
  edition: string;
  lang: string;
  title: string;
  authors: string[];
  subject: Subject;
  licence: Licence;
}
export interface BookIndex {
  books: BookEntry[];
}
export interface SectionEntry {
  id: string;
  number: string;
  title: string;
}
export interface Chapter extends SectionEntry {
  sections: SectionEntry[];
}
export interface Book extends BookEntry {
  source: { url: string; repository: string; commit: string; fetchedAt: string };
  changes: { en: string; sv: string }[];
  macros: Record<string, string>;
  chapters: Chapter[];
}
export interface Section extends SectionEntry {
  html: string;
  blocks: string[];
  figures: { id: string; number: string; caption: string }[];
}
export interface SearchEntry {
  kind: 'heading' | 'term';
  text: string;
  sectionId: string;
  anchor?: string;
}

export const INDEX_PATH = '/content/books/index.json';
export const editionPath = (book: Pick<BookEntry, 'id' | 'edition'>) => `/content/books/${book.id}/${book.edition}/`;
export const bookPath = (book: BookEntry) => `${editionPath(book)}book.json`;
export const searchPath = (book: BookEntry) => `${editionPath(book)}search.json`;
export const sectionPath = (book: BookEntry, sectionId: string) => `${editionPath(book)}sections/${sectionId}.json`;

export const libraryHref = (locale: Locale) => `/${locale}/library`;
export const bookHref = (locale: Locale, bookId: string) => `${libraryHref(locale)}/${bookId}`;
export const sectionHref = (locale: Locale, bookId: string, sectionId: string, anchor?: string) => `${bookHref(locale, bookId)}/${sectionId}${anchor ? `#${anchor}` : ''}`;

export const numbered = ({ number, title }: SectionEntry) => (number ? `${number} ${title}` : title);

type Fields = Record<string, unknown>;
const isRecord = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasStrings = (v: Fields, ...keys: string[]) => keys.every((k) => typeof v[k] === 'string');
const isList = (v: unknown, item: (x: unknown) => boolean) => Array.isArray(v) && v.every(item);
const isString = (v: unknown) => typeof v === 'string';
const isWebLink = (v: unknown) => typeof v === 'string' && v.startsWith('https://');
/** IDs go into addresses. */
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(v);

function isEntry(v: unknown): v is BookEntry {
  return (
    isRecord(v) &&
    isId(v['id']) &&
    hasStrings(v, 'edition', 'lang', 'title') &&
    /^[a-z]{2,3}(-[A-Z]{2})?$/.test(v['lang'] as string) &&
    /^[a-z0-9.-]+$/.test(v['edition'] as string) &&
    isList(v['authors'], isString) &&
    SUBJECTS.includes(v['subject'] as Subject) &&
    isRecord(v['licence']) &&
    hasStrings(v['licence'], 'name') &&
    isWebLink(v['licence']['url'])
  );
}

const isSectionEntry = (v: unknown): v is SectionEntry => isRecord(v) && isId(v['id']) && hasStrings(v, 'number', 'title');

export const isIndex = (v: unknown): v is BookIndex => isRecord(v) && isList(v['books'], isEntry);

/** A book without its licence, source or list of changes is refused: each page has to show them. */
export function isBook(v: unknown): v is Book {
  return (
    isEntry(v) &&
    'source' in v &&
    isRecord(v.source) &&
    isWebLink(v.source['url']) &&
    typeof v.source['fetchedAt'] === 'string' &&
    !Number.isNaN(Date.parse(v.source['fetchedAt'])) &&
    'changes' in v &&
    isList(v.changes, (c) => isRecord(c) && hasStrings(c, 'en', 'sv')) &&
    'macros' in v &&
    isRecord(v.macros) &&
    hasStrings(v.macros, ...Object.keys(v.macros)) &&
    'chapters' in v &&
    isList(v.chapters, (c) => isSectionEntry(c) && isList((c as Partial<Chapter>).sections, isSectionEntry))
  );
}

export function isSection(v: unknown): v is Section {
  return isSectionEntry(v) && hasStrings(v as unknown as Fields, 'html') && isList((v as Partial<Section>).blocks, isId) && Array.isArray((v as Partial<Section>).figures);
}

export function isSearch(v: unknown): v is { entries: SearchEntry[] } {
  return isRecord(v) && isList(v['entries'], (e) => isRecord(e) && (e['kind'] === 'heading' || e['kind'] === 'term') && hasStrings(e, 'text') && isId(e['sectionId']) && (e['anchor'] === undefined || isId(e['anchor'])));
}

/** `missing`: there is no such file, so checking the connection does not help. */
export type Loaded<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; missing?: true };

/** Reads a file of a book. No module API is involved, so books read with every backend down. */
export async function loadBookFile<T>(path: string, guard: (v: unknown) => v is T, fetchImpl: typeof fetch = fetch): Promise<Loaded<T>> {
  if (!path.startsWith('/content/books/') || path.includes('..')) return { state: 'error' };
  try {
    const response = await fetchImpl(path);
    if (response.status === 404) return { state: 'error', missing: true };
    if (!response.ok) return { state: 'error' };
    const body: unknown = await response.json();
    return guard(body) ? { state: 'ok', data: body } : { state: 'error' };
  } catch {
    return { state: 'error' };
  }
}
