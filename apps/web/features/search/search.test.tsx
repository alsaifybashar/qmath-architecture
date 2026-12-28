import { LessonBody } from '@qmath/render';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { Loaded } from '../lessons/bundles';
import { searchMessages } from './messages';
import { findLessons, fold, isSearchFile, lessonsOfTopic, searchPath, type SearchFile, type SearchLesson } from './search';

const bundle = vi.hoisted(() => ({ search: undefined as unknown }));
vi.mock('../lessons/use-bundle', () => ({
  useBundle: (path: string) => (path.endsWith('search.json') ? bundle.search : { state: 'ok', data: { courses: [{ courseId: 'C1', title: 'Calculus', premium: false }] } }),
}));
vi.mock('../lessons/use-progress', () => ({ useProgress: () => [undefined, () => undefined] }));
const { CourseCatalog } = await import('../lessons/views');
const { loadRenderer, SearchResults } = await import('./views');

const lesson = (lessonId: string, title: string, topics: string[] = [], headings: string[] = []): SearchLesson => ({ lessonId, courseId: 'C1', title, premium: false, topics, headings });
const lessons = [
  lesson('L1', 'Gränsvärden', ['Analys'], ['Definition', "L'Hôpitals regel"]),
  lesson('L2', 'Kedjeregeln', ['Derivator', 'Översikt'], ['Bevis']),
  lesson('L3', 'Pólya on problem solving'),
];
const ids = (query: string) => findLessons(lessons, query).map((l) => l.lessonId);

describe('findLessons', () => {
  it.each([
    ['a title', 'kedje', ['L2']],
    ['a topic', 'derivator', ['L2']],
    ['a heading', 'definition', ['L1']],
    ['any case', 'GRÄNSVÄRDEN', ['L1']],
    ['a missing accent', 'polya', ['L3']],
    ['an accent the text lacks', 'dérivator', ['L2']],
    ['a curly apostrophe', 'l’hopital', ['L1']],
    ['words from different places, in any order', ' bevis  kedjeregeln ', ['L2']],
  ])('finds a lesson by %s', (_name, query, expected) => expect(ids(query)).toEqual(expected));

  it.each(['gransvarden', 'oversikt', 'änalys', 'kedjeregeln definition', '', '  '])('finds nothing for %j', (query) => expect(ids(query)).toEqual([]));

  it('keeps only the headings that match', () => {
    expect(findLessons(lessons, 'gränsvärden hopital')[0]?.headings).toEqual(["L'Hôpitals regel"]);
    expect(findLessons(lessons, 'gränsvärden')[0]?.headings).toEqual([]);
  });

  it('keeps å, ä and ö apart from a and o, however they are typed', () => {
    expect(fold('Å Ä Ö É Ü')).toBe('å ä ö e u');
    expect(fold('a\u030a a\u0308 o\u0308')).toBe('å ä ö');
  });
});

describe('lessonsOfTopic', () => {
  const premium = (l: SearchLesson): SearchLesson => ({ ...l, premium: true });
  const find = (list: SearchLesson[], topic: string, billing = false) => lessonsOfTopic(list, 'C1', topic, billing).map((l) => l.lessonId);
  const many = ['L5', 'L4', 'L3', 'L2', 'L1'].map((id) => lesson(id, id, ['Kedjeregeln', 'Derivator']));

  it('gives every lesson with the topic, in the order of the file', () => {
    expect(find(many, 'Derivator')).toEqual(['L5', 'L4', 'L3', 'L2', 'L1']);
    expect(find(many, 'Integraler')).toEqual([]);
  });

  it('compares the course and the full name', () => {
    const list = [{ ...lesson('L0', 'x', ['Derivator']), courseId: 'C2' }, lesson('L1', 'Derivator', ['Derivator av högre ordning'], ['Derivator']), lesson('L2', 'x', ['Derivator'])];
    expect(find(list, 'Derivator')).toEqual(['L2']);
    expect(find(list, 'Derivator av')).toEqual([]);
  });

  it('allows for capitals, spaces and how an accent is typed, but not for another letter', () => {
    const list = [lesson('L1', 'x', ['Gränsvärden  i\u00a0oändligheten '])];
    expect(find(list, 'gra\u0308nsva\u0308rden i oändligheten')).toEqual(['L1']);
    expect(find(list, 'Gransvarden i oandligheten')).toEqual([]);
  });

  it('leaves out premium lessons while billing is off, else puts them last', () => {
    const list = [premium(lesson('P1', 'x', ['Derivator'])), lesson('L1', 'x', ['Derivator']), { ...lesson('P2', 'x', ['Derivator']), premium: undefined as never }];
    expect(find(list, 'Derivator')).toEqual(['L1']);
    expect(find(list, 'Derivator', true)).toEqual(['L1', 'P1', 'P2']);
  });
});

describe('the search file', () => {
  it('is next to the catalogue and is refused when malformed', () => {
    expect(searchPath('sv')).toBe('/content/v1/sv/search.json');
    expect(isSearchFile({ locale: 'sv', lessons })).toBe(true);
    for (const v of [null, {}, { lessons: [null] }, { lessons: [{ ...lessons[0], headings: undefined }] }, { lessons: [{ ...lessons[0], topics: [1] }] }]) expect(isSearchFile(v)).toBe(false);
  });
});

describe('search on the course page', () => {
  const page = (search: Loaded<SearchFile>) => {
    bundle.search = search;
    return renderToStaticMarkup(<CourseCatalog locale="sv" />);
  };
  afterEach(() => void (bundle.search = undefined));

  it('shows a labelled field above the courses', () => {
    const html = page({ state: 'ok', data: { lessons } });
    expect(html).toMatch(/role="search".*<label>Sök efter en lektion, ett ämne eller en rubrik<input type="search"/);
    expect(html).toContain('Calculus');
  });

  it.each<Loaded<SearchFile>>([{ state: 'error', missing: true }, { state: 'error' }, { state: 'loading' }])('hides the search and keeps the courses for %j', (state) => {
    const html = page(state);
    expect(html).not.toContain('role="search"');
    expect(html).toContain('Calculus');
  });

  const results = (renderer: Awaited<ReturnType<typeof loadRenderer>>, found = findLessons(lessons, 'bevis')) =>
    renderToStaticMarkup(<SearchResults locale="sv" lessons={found} courseTitles={new Map([['C1', 'Calculus']])} renderer={renderer} />);

  it('links each heading to the ID it has in the lesson, with its maths drawn and its own links left out', async () => {
    const headings = ['Bevis för $x^2$', 'Översikt', '[Källa](https://example.org) <b>'];
    const html = results(await loadRenderer(), [lesson('L2', 'Kedjeregeln', [], headings)]);
    const lessonHtml = renderToStaticMarkup(<LessonBody markdown={headings.map((h) => `## ${h}`).join('\n\n')} locale="sv" contents={() => null} />);
    const hrefs = [...html.matchAll(/<a href="([^"]*)"/g)].map((a) => a[1] ?? '');
    expect(hrefs.shift()).toBe('/sv/courses/C1/lessons/L2');
    expect(hrefs).toHaveLength(3);
    for (const href of hrefs) {
      const [path, id] = href.split('#');
      expect(path).toBe('/sv/courses/C1/lessons/L2');
      expect(lessonHtml).toContain(`<h2 id="${id}">`);
    }
    expect(html).toContain('class="katex"');
    expect(html).toContain('Källa &lt;b&gt;');
  });

  it('shows plain headings, and never throws, when the renderer cannot load', async () => {
    vi.doMock('@qmath/render', () => {
      throw new Error('offline');
    });
    const renderer = await loadRenderer();
    vi.doUnmock('@qmath/render');
    expect(renderer).toBeUndefined();
    expect(results(renderer)).toContain('I lektionen: Bevis</p>');
  });

  it('links a result to its lesson, with its course, topics and headings', () => {
    const html = results(undefined);
    expect(html).toContain('<a href="/sv/courses/C1/lessons/L2">Kedjeregeln</a>');
    expect(html.replace(/<[^>]+>/g, '')).toBe('KedjeregelnCalculusÄmnen: Derivator, ÖversiktI lektionen: Bevis');
  });

  it('points to the list of courses only when there is one', () => {
    for (const locale of LOCALES) {
      const { tryAgain } = searchMessages(locale);
      expect(tryAgain(true)).toMatch(/list/);
      expect(tryAgain(false)).not.toMatch(/list|course|kurs/);
    }
  });

  it('has every string in both locales', () => {
    for (const m of LOCALES.map(searchMessages)) for (const n of [0, 1, 2]) for (const v of Object.values(m)) expect(typeof v === 'function' ? v(n) : v).toMatch(/\S/);
  });
});
