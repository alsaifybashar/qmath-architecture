import type katexModule from 'katex';
import type { Locale } from '../../i18n/config';
import { editionPath, type Book } from './books';

/** Longest stretch of work before the page may answer to a touch again. */
const SLICE_MS = 16;

/**
 * Turns the `html` of a section into the elements of the page: formulas drawn, images and links with their full addresses.
 * Nothing in it loads or runs before it is put on the page.
 */
export async function buildSection(html: string, book: Pick<Book, 'id' | 'edition' | 'macros'>, locale: Locale, katex: Pick<typeof katexModule, 'renderToString'>): Promise<DocumentFragment> {
  const { content } = Object.assign(document.createElement('template'), { innerHTML: html });
  for (const img of content.querySelectorAll('img')) {
    img.src = editionPath(book) + img.getAttribute('src');
    img.loading = 'lazy';
  }
  for (const a of content.querySelectorAll<HTMLAnchorElement>('a[href^="/library/"]')) a.setAttribute('href', `/${locale}${a.getAttribute('href')}`);

  const drawn = new Map<string, HTMLTemplateElement>();
  let start = performance.now();
  for (const formula of content.querySelectorAll('.bk-fx')) {
    const displayMode = formula.classList.contains('bk-display');
    const tex = formula.textContent ?? '';
    const key = `${displayMode}${tex}`;
    let result = drawn.get(key);
    if (!result) {
      // The same limits as in the lessons and in the check of the converter. KaTeX can write a `\gdef` into the macros it gets, so each formula has its own copy.
      const markup = katex.renderToString(tex, { displayMode, macros: { ...book.macros }, trust: false, throwOnError: false, strict: 'ignore', maxExpand: 500, maxSize: 20 });
      result = Object.assign(document.createElement('template'), { innerHTML: markup });
      drawn.set(key, result);
    }
    formula.replaceChildren(result.content.cloneNode(true));
    // A browser slows the timers of a tab in the background down to one a second, and there nobody waits for the page.
    if (performance.now() - start > SLICE_MS && !document.hidden) {
      await new Promise((resolve) => setTimeout(resolve));
      start = performance.now();
    }
  }
  return content;
}
