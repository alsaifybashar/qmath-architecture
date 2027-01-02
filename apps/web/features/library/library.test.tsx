// @vitest-environment happy-dom
import katex from 'katex';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { SUBJECTS, isBook, isIndex, isSearch, isSection, loadBookFile, type Book } from './books';
import { markMessages } from './marks/messages';
import { libraryMessages } from './messages';
import { SectionView, markScrollable } from './reader';
import { fontsOf } from './formula-fonts';
import { holdPlace } from './place';
import { findInBooks } from './search';
import { buildSection } from './section-html';
import { testBook, testFiles, testIndex, testSearch, testSections } from './test-book';
import { COMING } from './coming-soon';
import { BookView, LibraryView } from './views';

const EDITION = '/content/books/made-up/2026-12-31.a';
let root: Root;
let files: Record<string, unknown>;
const requests: string[] = [];
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const text = () => document.body.textContent ?? '';
const hrefs = (selector: string) => [...document.querySelectorAll(`${selector} a`)].map((a) => a.getAttribute('href'));
const open = async (page: ReactElement, ready: () => boolean) => {
  await act(async () => root.render(page));
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(ready()).toBe(true);
  }, 4000);
};
const read = (sectionId = 'sec-vectors', locale: 'en' | 'sv' = 'en') => open(<SectionView locale={locale} bookId="made-up" sectionId={sectionId} />, () => ($('.qm-book-text')?.childElementCount ?? 0) > 0);
const alerted = () => $('[role="alert"]') !== null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  files = { ...testFiles };
  requests.length = 0;
  vi.stubGlobal('fetch', async (path: string) => {
    requests.push(path);
    if (files[path] === undefined) return new Response('', { status: 404 });
    const file = files[path];
    if (file instanceof Error) throw file;
    if (file instanceof Promise) return file;
    return typeof file === 'string' ? new Response(file) : Response.json(file);
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the files', () => {
  it('accepts the made-up book', () => {
    expect(isIndex(testIndex) && isBook(testBook) && isSearch(testSearch) && testSections.every(isSection)).toBe(true);
  });

  it('lists every block of a section in reading order', () => {
    for (const s of testSections) {
      const { content } = Object.assign(document.createElement('template'), { innerHTML: s.html });
      expect([...content.querySelectorAll('[data-block]')].map((b) => b.id)).toEqual(s.blocks);
    }
  });

  it.each<[string, Partial<Record<keyof Book, unknown>>]>([
    ['licence', { licence: undefined }],
    ['web address of the licence', { licence: { name: 'x', url: 'javascript:alert(1)' } }],
    ['source', { source: undefined }],
    ['date', { source: { ...testBook.source, fetchedAt: 'yesterday' } }],
    ['list of changes', { changes: undefined }],
    ['ID', { id: '../x' }],
    ['subject', { subject: 'poetry' }],
    ['edition', { edition: '../v1' }],
    ['language', { lang: 'en_US' }],
    ['language, but an empty one', { lang: '' }],
    ['macros', { macros: { '\\x': 1 } }],
    ['chapters', { chapters: [{ id: 'c', number: '1', title: 'x' }] }],
  ])('refuses a book with no usable %s', (_name, change) => expect(isBook({ ...testBook, ...change })).toBe(false));

  it('reads only from the folder of the books', async () => {
    for (const path of ['/content/v1/en/catalog.json', '/api/content/v1/access', 'https://example.org/content/books/index.json', '/content/books/../v1/premium/x.json']) {
      expect(await loadBookFile(path, isIndex)).toEqual({ state: 'error' });
    }
    expect(requests).toEqual([]);
  });

  it('tells a missing file from a broken one', async () => {
    const answer = (response: Response) => loadBookFile('/content/books/index.json', isIndex, async () => response);
    expect(await answer(new Response('', { status: 404 }))).toEqual({ state: 'error', missing: true });
    for (const response of [new Response('', { status: 500 }), new Response('<html>'), Response.json({ books: [{}] })]) expect(await answer(response)).toEqual({ state: 'error' });
  });
});

it('refuses search entries that cannot be an address', () => {
  for (const change of [{ sectionId: '../x' }, { sectionId: undefined }, { anchor: 'a b' }, { kind: 'chapter' }]) expect(isSearch({ entries: [{ ...testSearch.entries[0], ...change }] })).toBe(false);
});

describe('search', () => {
  const [book] = testIndex.books;
  const find = (query: string) => findInBooks(book ? [{ book, entries: testSearch.entries }] : [], query).map((h) => [h.text, h.section]);

  it('finds headings before index terms, with the section they stand in', () => {
    expect(find('MULTIPLE')).toEqual([
      ['Vectors and their multiples', undefined],
      ['Multiples', 'Vectors and their multiples'],
      ['multiple of a vector', 'Vectors and their multiples'],
    ]);
  });

  it('puts what is exactly the query first, and headings before terms however the file is ordered', () => {
    if (!book) throw new Error('no book');
    const entries = [
      { kind: 'term' as const, text: 'basis', sectionId: 's1', anchor: 'a' },
      { kind: 'term' as const, text: 'basis of a space', sectionId: 's1', anchor: 'b' },
      { kind: 'heading' as const, text: 'Change of basis', sectionId: 's2' },
      { kind: 'heading' as const, text: 'Basis', sectionId: 's3' },
    ];
    expect(findInBooks([{ book, entries }], ' BASIS ').map((h) => h.text)).toEqual(['Basis', 'basis', 'Change of basis', 'basis of a space']);
  });

  it('lets singular and plural find each other', () => {
    if (!book) throw new Error('no book');
    const pairs = [['basis', 'bases'], ['matrix', 'matrices'], ['vertex', 'vertices'], ['axis', 'axes'], ['property', 'properties'], ['eigenvalue', 'eigenvalues']];
    const entries = [...pairs.flat(), 'homogeneous', 'gauss'].map((text) => ({ kind: 'term' as const, text, sectionId: 's' }));
    const texts = (query: string) => findInBooks([{ book, entries }], query).map((h) => h.text);
    for (const [one = '', many = ''] of pairs) {
      expect(texts(one)).toEqual([one, many]);
      expect(texts(many)).toEqual([many, one]);
    }
    expect(texts('homogeneous')).toEqual(['homogeneous']);
    expect(texts('gauss')).toEqual(['gauss']);
    expect(texts('bias')).toEqual([]);
    entries.push(...['line', 'linear', 'summary', 'sum', 'form', 'transformation', 'subspace basis'].map((text) => ({ kind: 'term' as const, text, sectionId: 's' })));
    expect(['lines', 'sums', 'forms'].map(texts)).toEqual([['line'], ['sum'], ['form']]);
    expect(texts('bases')).toEqual(['bases', 'basis', 'subspace basis']);
  });

  it('allows for accents and curly apostrophes, wants every word, and finds nothing for spaces', () => {
    expect(find("vector hopital's")).toEqual([['Hôpital’s vector', 'Lines through the origin']]);
    expect(find('multiple line')).toEqual([]);
    expect(find('  ')).toEqual([]);
  });
});

describe('fontsOf', () => {
  it('names the fonts of the formulas that are there, and passes over a sheet that cannot be read', () => {
    const style = document.head.appendChild(document.createElement('style'));
    style.textContent = '.katex{font-family:KaTeX_Main}.katex .mathbb{font-family:KaTeX_AMS}.katex .mathbf{font-family:KaTeX_Main;font-weight:700}.katex .mathfrak{font-family:KaTeX_Fraktur}.katex .vlist{display:block}';
    const text = document.body.appendChild(document.createElement('div'));
    text.innerHTML = '<span class="katex"><span class="mathbb">R</span><span class="mathbf">v</span></span>';
    const closed = { get cssRules(): never { throw new Error('SecurityError'); } };
    vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([closed, style.sheet] as unknown as StyleSheetList);
    expect(fontsOf(text)).toEqual(['normal 400 1em KaTeX_Main', 'normal 400 1em KaTeX_AMS', 'normal 700 1em KaTeX_Main']);
    vi.restoreAllMocks();
    style.remove();
  });
});

describe('buildSection', () => {
  const build = async (html: string, macros = testBook.macros) => {
    const holder = document.createElement('div');
    holder.append(await buildSection(html, { ...testBook, macros }, 'sv', katex));
    return holder;
  };

  it('draws every formula and each distinct one once', async () => {
    const draw = vi.spyOn(katex, 'renderToString');
    const html = testSections[1]?.html ?? '';
    const built = await build(html);
    const formulas = [...built.querySelectorAll('.bk-fx')];
    expect(formulas.every((f) => f.querySelector('.katex math'))).toBe(true);
    expect(built.querySelector('.katex-error')).toBeNull();
    const distinct = new Set([...html.matchAll(/class="bk-fx( bk-display)?"[^>]*>([^<]*)</g)].map((f) => `${f[1]}${f[2]}`));
    expect(distinct.size).toBeLessThan(formulas.length);
    expect(draw).toHaveBeenCalledTimes(distinct.size);
  });

  it('does not let one formula change the macros of the next', async () => {
    const macros = { '\\x': 'a' };
    const built = await build('<p><span class="bk-fx">\\gdef\\x{b}\\x</span><span class="bk-fx">\\x</span></p>', macros);
    expect([...built.querySelectorAll('math mi')].map((n) => n.textContent)).toEqual(['b', 'a']);
    expect(macros).toEqual({ '\\x': 'a' });
  });

  it('shows a formula that KaTeX refuses as it is written, and keeps the rest', async () => {
    const built = await build('<p><span class="bk-fx">\\frac{1</span> <span class="bk-fx">\\href{javascript:alert(1)}{x}</span> text</p>');
    expect(built.textContent).toContain('\\frac{1');
    expect(built.querySelector('a')).toBeNull();
    expect(built.textContent).toContain('text');
  });

  it('completes the addresses of images and of links inside the book', async () => {
    const built = await build(testSections[1]?.html ?? '');
    expect(built.querySelector('img')?.getAttribute('src')).toBe(`${EDITION}/images/arrow.svg`);
    expect([...built.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/sv/library/made-up/sec-lines#lines-p1', '/sv/library/made-up/sec-vectors#act-1-b-hint-p1', 'https://example.org/more', 'https://example.org/made-up/sec-vectors.html#cell-1']);
  });
});

describe('the library page', () => {
  const m = libraryMessages('sv');
  const search = async (query: string) => {
    const input = $<HTMLInputElement>('input[type="search"]');
    await act(async () => input?.focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, query);
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('shows the books by subject, each in its own language', async () => {
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    expect([...document.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(SUBJECTS.map((s) => m.subjects[s]));
    expect(hrefs('.qm-book-shelf')).toEqual(['/sv/library/made-up']);
    expect($('.qm-book-shelf b')?.lang).toBe('en');
    expect($('.qm-book-shelf')?.textContent).toContain('På engelska');
    // A book that is not here yet cannot be opened.
    expect(document.querySelectorAll('.qm-book-soon')).toHaveLength(COMING.length);
    expect($('.qm-book-soon a')).toBeNull();
    expect($('.qm-book-soon strong')?.textContent).toBe(m.comingSoon);
  });

  it('drops the "coming soon" card of a book that is in the index', async () => {
    files['/content/books/index.json'] = { books: [{ ...testIndex.books[0], id: COMING[0]?.id }] };
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    expect(document.querySelectorAll('.qm-book-soon')).toHaveLength(COMING.length - 1);
  });

  it('finds a section by a word, and loads the search files only when the student goes to the field', async () => {
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    expect(requests).toEqual(['/content/books/index.json']);
    await search('multiple');
    expect($('[role="search"] [role="status"]')?.textContent).toBe('3 ställen hittades.');
    expect(hrefs('.qm-book-search')).toEqual(['/sv/library/made-up/sec-vectors', '/sv/library/made-up/sec-vectors#sub-multiples', '/sv/library/made-up/sec-vectors#def-multiple']);
    expect(document.getElementById($('input[type="search"]')?.getAttribute('aria-describedby') ?? '')?.textContent).toBe(m.searchHint);
    await search('zzz');
    expect($('[role="search"] [role="status"]')?.textContent).toBe(m.found(0, 20));
  });

  it('says when a book could not be searched', async () => {
    files[`${EDITION}/search.json`] = undefined;
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    await search('multiple');
    expect($('[role="search"] [role="status"]')?.textContent).toBe(m.searchFailed);
  });

  const second = { ...testIndex.books[0], id: 'second', title: 'Second Book' };
  const secondSearch = '/content/books/second/2026-12-31.a/search.json';
  const status = () => $('[role="search"] [role="status"]')?.textContent;

  it('shows what one book has when the other fails or hangs, and only the first results of many', async () => {
    files['/content/books/index.json'] = { books: [second, ...testIndex.books] };
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    await search('multiple');
    expect(status()).toBe(`3 ställen hittades. ${m.searchFailed}`);
    window.dispatchEvent(new Event('pagehide'));
    await act(async () => root.render(null));

    files[secondSearch] = new Promise(() => undefined);
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    expect(status()).toBe(`3 ställen hittades. ${m.loading}`);
    await act(async () => root.render(null));

    files[secondSearch] = { entries: Array.from({ length: 25 }, (_, i) => ({ kind: 'term', text: `multiple ${i}`, sectionId: 's' })) };
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    expect(status()).toBe(m.found(28, 20));
    expect(document.querySelectorAll('.qm-book-search li')).toHaveLength(20);
  });

  it('keeps the query in the address, and shows its results again', async () => {
    await open(<LibraryView locale="sv" />, () => $('.qm-book-shelf') !== null);
    const write = vi.spyOn(window.history, 'replaceState');
    for (const typed of ['m', 'mu', 'mul', 'multiple']) await search(typed);
    expect(write).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(window.location.search).toBe('?q=multiple'));
    expect(write).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    await open(<LibraryView locale="sv" />, () => $('.qm-book-search li') !== null);
    expect($<HTMLInputElement>('input[type="search"]')?.value).toBe('multiple');
    await search('');
    window.dispatchEvent(new Event('pagehide'));
    expect(window.location.search).toBe('');
    await search('vectors');
    $('.qm-book-search li a')?.addEventListener('click', (e) => e.preventDefault());
    await act(async () => $('.qm-book-search li a')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(window.location.search).toBe('?q=vectors');
  });

  it.each([
    ['no index', undefined, m.noBooks],
    ['an empty index', { books: [] }, m.noBooks],
    ['a broken index', '{', m.loadFailed],
  ])('explains %s', async (_name, index, message) => {
    files['/content/books/index.json'] = index;
    await open(<LibraryView locale="sv" />, () => text().includes(message));
  });
});

describe('the contents of a book', () => {
  it('lists every section, with the licence, the source and the changes', async () => {
    await open(<BookView locale="sv" bookId="made-up" />, () => $('.qm-book-chapters') !== null);
    expect(hrefs('.qm-book-chapters')).toEqual(testSections.map((s) => `/sv/library/made-up/${s.id}`));
    expect($('a.qm-button')?.getAttribute('href')).toBe('/sv/library/made-up/sec-vectors');
    expect(hrefs('.qm-book-about')).toEqual([testBook.source.url, testBook.licence.url]);
    expect($('.qm-book-about')?.textContent).toMatch(/31 december 2026.*Kodrutor visas som text\./);
  });

  it('explains a book that is not in the index', async () => {
    await open(<BookView locale="en" bookId="other" />, alerted);
    expect(text()).toContain(libraryMessages('en').bookNotFound);
    expect(requests).toEqual(['/content/books/index.json']);
  });
});

describe('the reader', () => {
  const m = libraryMessages('en');

  it('shows the text in the language of the book, with source, licence, contents and the ways on', async () => {
    await read('sec-vectors', 'sv');
    expect($('.qm-book-text')?.lang).toBe('en');
    expect($('h1')?.textContent).toBe('1.1 Vectors and their multiples');
    expect(document.title).toContain('1.1 Vectors and their multiples');
    expect(hrefs('#qm-book-headings')).toEqual(['#sub-multiples', '#sub-pictures']);
    expect(hrefs('.qm-contents-app')).toEqual(['/sv/library', '/sv/dashboard', '/sv/account']);
    expect($('.qm-reader-bar a')?.getAttribute('href')).toBe('/sv/library');
    expect(text()).toContain(markMessages('sv').visitor);
    expect(hrefs('.qm-book-about')).toEqual(['https://example.org/made-up/sec-vectors.html', testBook.licence.url]);
    expect(hrefs('.qm-book-pager')).toEqual(['/sv/library/made-up/ch-start-intro', '/sv/library/made-up/sec-lines']);
    expect($('.qm-book-contents [aria-current="page"]')?.textContent).toBe('1.1 Vectors and their multiples');
    expect([...document.querySelectorAll<HTMLDetailsElement>('.qm-book-contents details')].map((d) => d.open)).toEqual([true, false, false]);
    expect(requests.every((path) => path.startsWith('/content/books/'))).toBe(true);
  });

  it('has only the ways on that exist', async () => {
    await read('ch-start-intro');
    expect(hrefs('.qm-book-pager')).toEqual(['/en/library/made-up/sec-vectors']);
  });

  it('keeps the text size on the device, and the elements of the text', async () => {
    await read();
    const first = $('#p1');
    const press = (name: string) => act(async () => $(`button[aria-label="${name}"]`)?.click());
    await press(m.larger);
    expect($('.qm-reader > article')?.style.getPropertyValue('--qm-book-size')).toBe('1.1');
    expect($('.qm-contents-size [role="status"]')?.textContent).toBe(m.textSize(110));
    expect($('#p1')).toBe(first);
    for (let i = 0; i < 9; i += 1) await press(m.larger);
    expect($(`button[aria-label="${m.larger}"]`)?.getAttribute('aria-disabled')).toBe('true');
    await act(async () => root.render(null));
    await read();
    expect($('.qm-reader > article')?.style.getPropertyValue('--qm-book-size')).toBe('1.45');
  });

  it('searches in the book, and leaves the address alone', async () => {
    await read();
    const input = $<HTMLInputElement>('.qm-book-contents input');
    const write = vi.spyOn(window.history, 'replaceState');
    await act(async () => input?.focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'multiple');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(hrefs('.qm-book-results')).toContain('/en/library/made-up/sec-vectors#sub-multiples');
    window.dispatchEvent(new Event('pagehide'));
    expect(write.mock.calls.filter(([, , url]) => String(url ?? '').includes('q='))).toEqual([]);
  });

  it('takes the icons away on the way down, and brings them back on the way up', async () => {
    await read();
    const away = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      return $('.qm-reader-bar')?.hasAttribute('data-away');
    };
    window.dispatchEvent(new Event('wheel'));
    expect([40, 400, 402, 300, 900].map(away)).toEqual([false, true, true, false, true]);
    holdPlace({ id: 'p1', offset: 0, height: 0 });
    expect(away(1800)).toBe(false);
    window.dispatchEvent(new Event('wheel'));
    expect(away(2400)).toBe(true);
  });

  it('shuts what lies behind the open panel, and opens it again before the panel closes', async () => {
    await read();
    const shut = async (newState: string) => {
      await act(async () => $('.qm-book-contents')?.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState })));
      return ['.qm-reader-bar', '#qm-book-article', '.qm-book-contents'].map((s) => $(s)?.hasAttribute('inert'));
    };
    expect(await shut('open')).toEqual([true, true, false]);
    expect(await shut('closed')).toEqual([false, false, false]);
  });

  it('goes again to the part that the address already names', async () => {
    await read();
    window.location.hash = '#sub-multiples';
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('sub-multiples'));
    (document.activeElement as HTMLElement).blur();
    await act(async () => $('#qm-book-headings a')?.click());
    expect(document.activeElement?.id).toBe('sub-multiples');
  });

  it('opens the part that the address names, also inside a folded hint', async () => {
    window.location.hash = '#act-1-b-hint-p1';
    await read();
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('act-1-b-hint-p1'));
    expect($('#act-1-b-hint-p1')?.closest('details')?.open).toBe(true);
  });

  it('goes to a part when the address changes', async () => {
    await read();
    window.location.hash = '#ex-1-p1';
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('ex-1-p1'));
  });

  it('goes to a target outside the text, as the skip link does', async () => {
    await read();
    window.location.hash = '#qm-book-article';
    await vi.waitFor(() => expect(document.activeElement).toBe($('.qm-reader > article')));
  });

  it('holds the place when the text size changes', async () => {
    await read();
    const block = $('#p1') as HTMLElement;
    const size = () => Number($('.qm-reader > article')?.style.getPropertyValue('--qm-book-size'));
    let scroll = 0;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = (this === block ? 200 * size() : 0) - scroll;
      return { top, height: 100, bottom: top + 100 } as DOMRect;
    });
    vi.spyOn(window, 'scrollBy').mockImplementation(((_: number, y: number) => void (scroll += y)) as typeof window.scrollBy);
    await act(async () => $(`button[aria-label="${m.larger}"]`)?.click());
    expect(size()).toBe(1.1);
    expect(block.getBoundingClientRect().top).toBeCloseTo(200);
  });

  it('looks for wide boxes again when the browser has drawn a part', async () => {
    await read();
    const box = $('.katex-display') as HTMLElement;
    vi.spyOn(box, 'scrollWidth', 'get').mockReturnValue(900);
    vi.spyOn(box, 'clientWidth', 'get').mockReturnValue(300);
    expect(box.hasAttribute('tabindex')).toBe(false);
    $('.qm-book-text')?.dispatchEvent(new Event('contentvisibilityautostatechange'));
    expect(box.tabIndex).toBe(0);
  });

  it('makes a stop only of what is wider than its box and is laid out', async () => {
    await read();
    const text = $('.qm-book-text') as HTMLElement;
    const [first, second, third] = [...text.querySelectorAll<HTMLElement>('.bk-row, .bk-scroll, .bk-code')];
    if (!first || !second || !third) throw new Error('no boxes');
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this === first || this === third ? 900 : 100;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    third.checkVisibility = () => false;
    second.tabIndex = -1;
    markScrollable(text);
    expect([first, second, third].map((b) => b.getAttribute('tabindex'))).toEqual(['0', '-1', null]);
    first.style.flexWrap = 'wrap';
    markScrollable(text);
    expect(first.hasAttribute('tabindex')).toBe(false);
    first.style.flexWrap = '';
    markScrollable(text);
    expect(first.tabIndex).toBe(0);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    markScrollable(text);
    expect(first.hasAttribute('tabindex')).toBe(false);
  });

  it('makes a stop of a formula in a line when one of its parts is wider than the line', async () => {
    await read();
    const text = $('.qm-book-text') as HTMLElement;
    const [wide, other] = [...text.querySelectorAll<HTMLElement>('.bk-fx:not(.bk-display) > .katex')];
    const part = wide?.querySelector<HTMLElement>('.katex-base');
    if (!wide || !other || !part) throw new Error('no formulas');
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    let widest: HTMLElement = part;
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this === widest ? 900 : 100;
    });
    markScrollable(text);
    expect([wide, other].map((f) => f.getAttribute('tabindex'))).toEqual(['0', null]);
    // As a box it scrolls itself, and stays a stop.
    widest = wide;
    markScrollable(text);
    expect(wide.tabIndex).toBe(0);
    widest = other.ownerDocument.body;
    markScrollable(text);
    expect(wide.hasAttribute('tabindex')).toBe(false);
  });

  it('explains formulas that cannot be drawn', async () => {
    vi.spyOn(katex, 'renderToString').mockImplementation(() => {
      throw new Error('no KaTeX');
    });
    await open(<SectionView locale="en" bookId="made-up" sectionId="sec-vectors" />, alerted);
    expect($('[role="alert"]')?.textContent).toBe(m.loadFailed);
  });

  it('explains a missing section without asking for a file outside the book', async () => {
    await open(<SectionView locale="en" bookId="made-up" sectionId="..%2Fbook" />, alerted);
    expect(text()).toContain(m.sectionNotFound);
    expect(requests).toEqual(['/content/books/index.json', `${EDITION}/book.json`]);
  });

  it.each([
    ['a missing book', '/content/books/index.json', { books: [] }, m.bookNotFound],
    ['a broken book', `${EDITION}/book.json`, { ...testBook, licence: undefined }, m.loadFailed],
    ['a missing file of a section', `${EDITION}/sections/sec-vectors.json`, undefined, m.sectionNotFound],
    ['a broken section', `${EDITION}/sections/sec-vectors.json`, '{"id":"sec-vec', m.loadFailed],
    ['no connection', `${EDITION}/sections/sec-vectors.json`, new Error('offline'), m.loadFailed],
  ])('explains %s', async (_name, path, file, message) => {
    files[path] = file;
    await open(<SectionView locale="en" bookId="made-up" sectionId="sec-vectors" />, alerted);
    expect($('[role="alert"]')?.textContent).toBe(message);
  });
});

it('has every string in both languages', () => {
  const [en, sv] = LOCALES.map(libraryMessages);
  expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
  for (const m of [en, sv]) for (const s of SUBJECTS) expect(m?.subjects[s]).toMatch(/\S/);
  expect(en?.inLanguage('en')).toBe('In English');
  expect(sv?.inLanguage('en')).toBe('På engelska');
});
