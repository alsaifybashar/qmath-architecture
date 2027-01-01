// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import book from '../../public/content/books/austin-linear-algebra/2026-12-28/book.json';
import index from '../../public/content/books/index.json';
import type { Locale } from '../../i18n/config';
import { MistakesView } from '../mistakes/mistakes-view';
import { PracticeView } from '../practice/practice-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C', notFound: vi.fn() }));
// happy-dom has no rules for these, and the exercises and the note of a lesson are not what is tested here.
vi.mock('next/dynamic', () => ({
  default: () => (props: { contents?: (headings: never[]) => React.ReactNode }) => props.contents?.([]) ?? null,
}));
const { LessonView } = await import('./views');

const BOOK = 'austin-linear-algebra';
const section = (sectionId: string, bookId = BOOK) => ({ bookId, sectionId, title: `Old title of ${sectionId}` });
const FIVE = ['sec-eigen-intro', 'sec-eigen-find', 'sec-eigen-diag', 'sec-span', 'chap4-2'];
const HEADING: Record<Locale, string> = { en: 'Read about this in the book', sv: 'Läs om detta i boken (på engelska)' };
const href = (id: string, locale = 'en') => `/${locale}/library/${BOOK}/${id}`;

let root: Root;
/** What each static file holds; a path that is not here fails, as every API does unless a test sets one. */
let files: Record<string, unknown>;
/** How the rest fails; 404 is not tried again. */
let down: number;
/** Until this ends, no file of a book arrives. */
let late: Promise<void>;
let requests: string[];

/** The catalogue in both languages: topic T1 "Eigenvalues" with these sections, and T2 "Limits". */
function course(sections: unknown, limits?: unknown) {
  for (const locale of ['en', 'sv']) {
    const topics = [{ topicId: 'T1', title: 'Eigenvalues', bookSections: sections }, { topicId: 'T2', title: 'Limits', ...(limits ? { bookSections: limits } : {}) }];
    files[`/content/v1/${locale}/catalog.json`] = { locale, courses: [{ courseId: 'C', title: 'Algebra', premium: false, topics }] };
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  requests = [];
  down = 503;
  late = Promise.resolve();
  files = { '/content/books/index.json': index, [`/content/books/${BOOK}/2026-12-28/book.json`]: book };
  for (const locale of ['en', 'sv']) {
    files[`/content/v1/${locale}/courses/C/outline.json`] = { courseId: 'C', title: 'Algebra', chapters: [{ chapterId: 'K', title: 'One', lessons: [{ lessonId: 'L1', title: 'First', premium: false, bundlePath: '/content/v1/L1.json' }] }] };
    files[`/content/v1/${locale}/search.json`] = { locale, lessons: [{ lessonId: 'L1', courseId: 'C', title: 'First', premium: false, topics: ['Eigenvalues'], headings: [] }] };
  }
  files['/content/v1/L1.json'] = { lessonId: 'L1', version: 1, title: 'First', body: 'Text' };
  vi.stubGlobal('fetch', async (url: string) => {
    const { pathname } = new URL(url, 'http://x');
    requests.push(pathname);
    if (pathname.startsWith('/content/books/')) await late;
    return pathname in files ? Response.json(files[pathname]) : Response.json({}, { status: down });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const show = async (page: React.ReactNode) => {
  await act(async () => root.render(page));
  for (let i = 0; i < 10; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
};
const places = () => [...document.querySelectorAll('.qm-book-links')];
const links = (place: ParentNode = document) => [...place.querySelectorAll('.qm-book-links a')].map((a) => a.getAttribute('href'));
const lesson = (locale: Locale = 'en') => <LessonView locale={locale} courseId="C" lessonId="L1" />;
const practice = (topicId?: string) => <PracticeView locale="en" owner="U" courseId="C" topicId={topicId} />;

describe('a lesson', () => {
  it.each(['en', 'sv'] as const)('in %s links five sections by number and title in the language of the book, with every API down', async (locale) => {
    course(FIVE.map((id) => section(id)));
    await show(lesson(locale));
    expect(links()).toEqual(FIVE.map((id) => href(id, locale)));
    const [first] = document.querySelectorAll('.qm-book-links a');
    expect(first?.textContent).toBe('4.1 An introduction to eigenvalues and eigenvectors');
    expect(first?.getAttribute('lang')).toBe('en');
    // A section without a number has its chapter first.
    expect([...document.querySelectorAll('.qm-book-links a')].at(-1)?.textContent).toBe('4 Eigenvalues and eigenvectors: Introduction');
    const list = document.querySelector('.qm-book-links ul');
    expect(document.getElementById(list?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(HEADING[locale]);
    expect(places()[0]?.compareDocumentPosition(document.querySelector('.qm-lesson-end') as Element)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  it('leaves out a section and a book that are gone', async () => {
    course([section('sec-gone'), section('sec-span'), section('sec-span', 'another-book')]);
    await show(lesson());
    expect(links()).toEqual([href('sec-span')]);
  });

  it.each([
    ['all sections are gone', () => course([section('sec-gone')])],
    ['the lesson has another topic', () => course([], [section('sec-span')])],
    ['the catalogue is older than the field', () => course(undefined)],
    ['the catalogue does not load', () => void Reflect.deleteProperty(files, '/content/v1/en/catalog.json')],
    ['the book does not load', () => void Reflect.deleteProperty(files, `/content/books/${BOOK}/2026-12-28/book.json`)],
    ['the book has no proper language', () => void (files[`/content/books/${BOOK}/2026-12-28/book.json`] = { ...book, lang: 'x' })],
    ['the list of books does not load', () => void Reflect.deleteProperty(files, '/content/books/index.json')],
  ])('shows its text and no heading without links when %s', async (_, change) => {
    course([section('sec-span')]);
    change();
    await show(lesson());
    expect(document.querySelector('h1')?.textContent).toBe('First');
    expect(places()).toEqual([]);
  });

  it('asks for no file of a book before its text is there', async () => {
    course([section('sec-span')]);
    delete files['/content/v1/L1.json'];
    await show(lesson());
    expect(requests.filter((r) => r.includes('/books/') || r.endsWith('search.json'))).toEqual([]);
  });
});

describe('practice', () => {
  it('links the sections of its topic below the set', async () => {
    course([section('sec-span')]);
    files['/api/adaptive/v1/practice-sets'] = { itemIds: ['A'], unattemptedCount: 1 };
    files['/api/content/v1/exercises'] = { items: [{ exerciseId: 'A', type: 'tf', stem: 'Stem' }] };
    await show(practice('T1'));
    expect(document.querySelector('.qm-exercise')).not.toBeNull();
    expect(links()).toEqual([href('sec-span')]);
    const last = [...document.querySelectorAll('button')].at(-1) as Element;
    expect(last.compareDocumentPosition(places()[0] as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('links them when no set loads, and nothing for another topic or a whole course', async () => {
    course([section('sec-span')]);
    down = 404;
    await show(practice('T1'));
    expect(document.querySelector('[role=alert]')).not.toBeNull();
    expect(links()).toEqual([href('sec-span')]);
    await show(practice('T2'));
    expect(links()).toEqual([]);
    await show(practice());
    expect(links()).toEqual([]);
  });
});

describe('my mistakes', () => {
  const mistake = (id: string, topicId: string) => ({ attemptId: `A${id}`, exerciseId: id, status: 'GRADED', correct: false, score: 0, maxScore: 1, topicIds: [topicId], submittedAt: '2026-12-26T12:00:00Z' });
  beforeEach(() => {
    course([section('sec-span')], [section('sec-eigen-intro'), section('sec-gone')]);
    files['/api/exams/v1/mistakes'] = { items: [mistake('A', 'T1'), mistake('B', 'T2')], nextCursor: null };
  });

  it('links the sections of each topic below its mistakes, and reads the book once', async () => {
    files['/api/content/v1/exercises'] = { items: ['A', 'B'].map((exerciseId) => ({ exerciseId, type: 'tf', stem: 'Stem' })) };
    await show(<MistakesView locale="en" owner="U" />);
    expect([...document.querySelectorAll('.qm-mistakes > section')].map((s) => links(s))).toEqual([[href('sec-span')], [href('sec-eigen-intro')]]);
    expect(requests.filter((r) => r.endsWith('book.json'))).toHaveLength(1);
  });

  it('shows the links before the book is read, and then only takes away the one that is gone', async () => {
    files['/api/content/v1/exercises'] = { items: ['A', 'B'].map((exerciseId) => ({ exerciseId, type: 'tf', stem: 'Stem' })) };
    let arrive = () => {};
    late = new Promise((done) => (arrive = done));
    await show(<MistakesView locale="en" owner="U" />);
    expect([...document.querySelectorAll('.qm-book-links a')].map((a) => a.textContent)).toEqual(['sec-span', 'sec-eigen-intro', 'sec-gone'].map((id) => `Old title of ${id}`));
    arrive();
    await show(<MistakesView locale="en" owner="U" />);
    expect([...document.querySelectorAll('.qm-book-links a')].map((a) => a.textContent)).toEqual(['2.3 The span of a set of vectors', '4.1 An introduction to eigenvalues and eigenvectors']);
  });

  it('links them while content is down', async () => {
    down = 404;
    await show(<MistakesView locale="en" owner="U" />);
    expect(document.querySelector('.qm-exercise')).toBeNull();
    expect(links()).toEqual([href('sec-span'), href('sec-eigen-intro')]);
  });
});

describe('an exam', () => {
  /** Every file of our own that `file` imports, directly or through others. */
  function reach(file: string, seen = new Set<string>()): string[] {
    if (!seen.has(file)) {
      seen.add(file);
      for (const [, path = ''] of readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)) {
        const found = ['.tsx', '.ts'].map((end) => join(dirname(file), path + end)).find((f) => existsSync(f));
        if (found) reach(found, seen);
      }
    }
    return [...seen];
  }
  const from = (path: string) => reach(join(import.meta.dirname, path));

  it('has no link to a book: the page cannot even reach the component, and the exercises it shares with practice have none', () => {
    const page = from('../../app/[locale]/(app)/exams/[attemptId]/page.tsx');
    expect(page.length).toBeGreaterThan(5);
    const links = (files: string[]) => files.some((f) => f.endsWith('/book-links.tsx'));
    expect([page, from('../exercises/views.tsx'), from('./views.tsx')].map(links)).toEqual([false, false, true]);
  });
});
