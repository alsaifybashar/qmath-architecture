import type { Config } from '../src/config.js';
import type { Input } from '../src/book.js';
import type { Image } from '../src/image.js';

/** A page as PreTeXt publishes it, around some content. */
export const page = (content: string, macros = '\\newcommand{\\vvec}{{\\mathbf v}}\n\\newcommand{\\amp}{&amp;}'): string => `<!DOCTYPE html><html><head>
<style>@counter-style ptx-marker-1 { system: extends lower-alpha; prefix: ''; suffix: '. '; }</style></head><body>
<nav id="ptx-toc" class="ptx-toc"><ul class="structural toc-item-list contains-active"><li class="toc-item toc-chapter"><div class="toc-title-box"><a href="chap1.html" class="internal"><span class="codenumber">1</span> <span class="title">First</span></a></div>
<ul class="structural toc-item-list"><li class="toc-item toc-section active"><div class="toc-title-box"><a href="sec-a.html" class="internal"><span class="codenumber">1.1</span> <span class="title">Vectors</span></a></div></li></ul></li></ul></nav>
<div id="latex-macros"><span class="process-math">\\(${macros}\\)</span></div>
<div id="ptx-content" class="ptx-content"><section class="section" id="sec-a"><h1 class="heading hide-type"><span class="type">Section</span><span class="codenumber">1.1</span> <span class="title">Vectors</span></h1>
${content}
</section></div></body></html>`;

export const text = (inner: string, id = 'sec-a-1') => `<div class="para" id="${id}">${inner}<div class="autopermalink" aria-hidden="true"><a tabindex="-1" href="#${id}">#</a></div></div>`;

export const index = (href = 'sec-a.html#sec-a-1') => `<div id="ptx-content"><div class="indexitem">vector<span class="indexknowl"> <a class="xref" href="${href}">Paragraph</a></span></div></div>`;

export const config: Config = {
  id: 'test-book',
  edition: '1',
  lang: 'en',
  title: 'Test',
  authors: ['A. Author'],
  subject: 'linear-algebra',
  licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  source: { url: 'https://example.org/', repository: 'https://example.org/source', commit: '0'.repeat(40) },
  changes: [{ en: 'The look.', sv: 'Utseendet.' }],
  contents: 'sec-a',
  index: 'index',
  column: 600,
  macros: {},
  pictures: {},
  dataColours: {},
  indexWords: {},
  https: ['http://old.example/'],
  xml: { root: 'book.xml', components: ['production'] },
};

export const image: Image = { name: 'a.svg', bytes: Buffer.from('<svg/>'), width: 100, height: 50 };

export const chapter = (more = '') => `<div id="ptx-content"><section class="chapter" id="chap1"><h1 class="heading">First</h1> <nav class="summary-links"></nav>${more}</section></div>`;

/** The pages of a book with one chapter. */
export const pages = (content: string, { terms = index(), first = chapter(), macros }: { terms?: string; first?: string; macros?: string } = {}) => (id: string) =>
  id === 'index' ? terms : id === 'chap1' ? first : page(content, macros);

export const input = (content: string, more: Partial<Input> = {}): Input => ({
  config,
  fetchedAt: '2026-12-31',
  page: pages(content),
  images: new Map([['generated/a-diagcess.svg', image]]),
  describe: () => 'A vector',
  ...more,
});
