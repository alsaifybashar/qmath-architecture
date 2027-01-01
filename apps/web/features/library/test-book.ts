import type { Book, BookIndex, SearchEntry, Section } from './books';

/** A made-up book for the tests, with every markup of docs/plans/library/format.md. It is never served to students. */
const entry = {
  id: 'made-up',
  edition: '2026-12-31.a',
  lang: 'en',
  title: 'A Made-Up Book of Vectors',
  authors: ['Test Author', 'Second Author'],
  subject: 'linear-algebra' as const,
  licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
};

export const testIndex: BookIndex = { books: [entry] };

export const testBook: Book = {
  ...entry,
  source: { url: 'https://example.org/made-up/', repository: 'https://example.org/made-up.git', commit: '0123abc', fetchedAt: '2026-12-31' },
  changes: [
    { en: 'The look.', sv: 'Utseendet.' },
    { en: 'Code cells are shown as text.', sv: 'Kodrutor visas som text.' },
  ],
  macros: { '\\vvec': '\\mathbf{v}', '\\amp': '&', '\\twovec': '\\begin{bmatrix}#1\\\\#2\\end{bmatrix}' },
  chapters: [
    { id: 'ch-start', number: '1', title: 'Vectors', sections: [{ id: 'ch-start-intro', number: '', title: 'Before we start' }, { id: 'sec-vectors', number: '1.1', title: 'Vectors and their multiples' }] },
    { id: 'ch-lines', number: '2', title: 'Lines', sections: [{ id: 'sec-lines', number: '2.1', title: 'Lines through the origin' }] },
    { id: 'app-a', number: 'A', title: 'Symbols', sections: [{ id: 'sec-symbols', number: '', title: 'List of symbols' }] },
  ],
};

export const testSearch: { entries: SearchEntry[] } = {
  entries: [
    { kind: 'heading', text: 'Before we start', sectionId: 'ch-start-intro' },
    { kind: 'heading', text: 'Vectors and their multiples', sectionId: 'sec-vectors' },
    { kind: 'heading', text: 'Multiples', sectionId: 'sec-vectors', anchor: 'sub-multiples' },
    { kind: 'heading', text: 'Lines through the origin', sectionId: 'sec-lines' },
    { kind: 'term', text: 'multiple of a vector', sectionId: 'sec-vectors', anchor: 'def-multiple' },
    { kind: 'term', text: 'Hôpital’s vector', sectionId: 'sec-lines', anchor: 'lines-p1' },
  ],
};

const vectors: Section = {
  id: 'sec-vectors',
  number: '1.1',
  title: 'Vectors and their multiples',
  blocks: [
    'p1', 'p2', 'eq-long', 'def-multiple-p1', 'eq-multiple', 'ex-1-p1', 'act-1-p1', 'act-1-a-p1', 'act-1-a-li1', 'act-1-a-li2', 'act-1-b-p1', 'act-1-b-hint-p1',
    'exe-1-p1', 'thm-1-p1', 'prf-1-p1', 'note-1-p1', 'fig-1-text-p1', 'fig-1-more-p1', 'fig-1-cap', 'tab-h1', 'tab-h2', 'tab-c1', 'tab-c2', 'tab-1-cap', 'code-1', 'li-1', 'li-1-1', 'li-1-2', 'li-2', 'dt-1', 'dd-1', 'quote-1', 'div-1', 'p-last',
  ],
  figures: [
    { id: 'fig-1', number: '1.1.5', caption: 'The vector v and its double.' },
    { id: 'tab-1', number: '1.1.6', caption: 'Lengths.' },
  ],
  html: `
<p id="p1" data-block>A vector <span class="bk-fx">\\vvec</span> has a length and a direction. We draw <span class="bk-fx">\\vvec</span> as an <em>arrow</em>, and <strong>never</strong> as a point.</p>
<p id="p2" data-block>Compare <a href="/library/made-up/sec-lines#lines-p1">the first line</a>, <a href="/library/made-up/sec-vectors#act-1-b-hint-p1">a hint below</a> and <a href="https://example.org/more" rel="noreferrer">a page elsewhere</a>. The set <span class="bk-fx">\\{\\vvec : 0 &lt; |\\vvec| &lt; 1\\}</span> is open<sup>1</sup>, and H<sub>2</sub>O is not a set. See <cite>Another Book</cite>.</p>
<div class="bk-fx bk-display" id="eq-long" data-block>\\vvec_1 + \\vvec_2 + \\vvec_3 + \\vvec_4 + \\vvec_5 + \\vvec_6 + \\vvec_7 + \\vvec_8 + \\vvec_9 + \\vvec_{10} + \\vvec_{11} + \\vvec_{12} + \\vvec_{13} + \\vvec_{14} + \\vvec_{15} + \\vvec_{16} = \\twovec{0}{0}</div>
<section class="bk-section" id="sub-multiples"><h2>Multiples</h2>
<div class="bk-box" data-kind="definition" id="def-multiple"><p class="bk-box-title">Definition 1.1.1.</p>
<p id="def-multiple-p1" data-block>A <em>multiple</em> of <span class="bk-fx">\\vvec</span> is</p>
<div class="bk-fx bk-display" id="eq-multiple" data-block data-number="1.1.1">c\\twovec{x}{y} = \\twovec{cx}{cy}</div></div>
<div class="bk-box" data-kind="example" id="ex-1"><p class="bk-box-title">Example 1.1.2.</p><p id="ex-1-p1" data-block>With <span class="bk-fx">c = 2</span> the arrow is twice as long.</p></div>
<div class="bk-box" data-kind="activity" id="act-1"><p class="bk-box-title">Activity 1.1.3.</p>
<p id="act-1-p1" data-block>Work with <span class="bk-fx">\\vvec = \\twovec{1}{2}</span>.</p>
<div class="bk-box" data-kind="activity" id="act-1-a"><p class="bk-box-title">(a)</p><p id="act-1-a-p1" data-block>Sketch these vectors.</p><ol type="i" start="2"><li id="act-1-a-li1" data-block><span class="bk-fx">2\\vvec</span></li><li id="act-1-a-li2" data-block><span class="bk-fx">-\\vvec</span></li></ol></div>
<div class="bk-box" data-kind="activity" id="act-1-b"><p class="bk-box-title">(b)</p><p id="act-1-b-p1" data-block>Which multiple of <span class="bk-fx">\\vvec</span> has length 0?</p><details class="bk-more"><summary>Hint</summary><p id="act-1-b-hint-p1" data-block>Try <span class="bk-fx">c = 0</span>.</p></details></div></div>
<div class="bk-box" data-kind="exercise" id="exe-1"><p class="bk-box-title">1.</p><p id="exe-1-p1" data-block>Find <span class="bk-fx">3\\vvec</span>.</p></div>
<div class="bk-box" data-kind="theorem" id="thm-1"><p class="bk-box-title">Proposition 1.1.4. Order of multiples.</p><p id="thm-1-p1" data-block><span class="bk-fx">a(b\\vvec) = (ab)\\vvec</span></p></div>
<div class="bk-box" data-kind="proof" id="prf-1"><p class="bk-box-title">Proof.</p><p id="prf-1-p1" data-block>Multiply each entry.</p></div>
<div class="bk-box" data-kind="note" id="note-1"><p class="bk-box-title">Note.</p><p id="note-1-p1" data-block>The zero vector has no direction.</p></div>
</section>
<section class="bk-section" id="sub-pictures"><h2>Pictures and tables</h2>
<h3>A picture</h3>
<figure class="bk-figure" id="fig-1"><div class="bk-row"><div><p id="fig-1-text-p1" data-block>The double of an arrow points the same way.</p></div><img src="images/arrow.svg" alt="An arrow from the origin to (1, 2)" width="300" height="300"><img src="images/arrow.svg" alt="An arrow from the origin to (2, 4)" width="300" height="300"></div>
<details class="bk-more"><summary>Describe the figure</summary><p id="fig-1-more-p1" data-block>Two arrows on a grid.</p></details>
<figcaption id="fig-1-cap" data-block>Figure 1.1.5. The vector <span class="bk-fx">\\vvec</span> and its double.</figcaption></figure>
<h3>A table</h3>
<figure class="bk-figure" id="tab-1"><div class="bk-scroll"><table><thead><tr><th id="tab-h1" data-block>Vector</th><th id="tab-h2" data-block>Length</th></tr></thead><tbody><tr><td id="tab-c1" data-block><span class="bk-fx">\\twovec{3}{4}</span></td><td id="tab-c2" data-block>5</td></tr></tbody></table></div><figcaption id="tab-1-cap" data-block>Table 1.1.6. Lengths.</figcaption></figure>
<h4>Code</h4>
<pre class="bk-code" id="code-1" data-block>v = vector([1, 2])
print(2 * v, "a long line of code that does not fit on the screen of a phone, so it scrolls")</pre>
<p class="bk-cell"><a href="https://example.org/made-up/sec-vectors.html#cell-1" rel="noreferrer">Empty Sage cell: open it on the author’s page</a></p>
<ul><li><p id="li-1" data-block>One</p><ol type="a"><li id="li-1-1" data-block>first</li><li id="li-1-2" data-block>second<br>line</li></ol></li><li id="li-2" data-block>Two</li></ul>
<dl><dt id="dt-1" data-block>Scalar</dt><dd id="dd-1" data-block>A number, such as <code>c</code>.</dd></dl>
<blockquote><p id="quote-1" data-block>A quotation.</p></blockquote>
<div id="div-1" data-block>Text that stands directly in a <span>div</span>.</div>
<p id="p-last" data-block>The end.</p></section>`,
};

const short = (id: string, number: string, title: string, block: string, html: string): Section => ({ id, number, title, blocks: [block], figures: [], html });

export const testSections: Section[] = [
  short('ch-start-intro', '', 'Before we start', 'intro-p1', '<p id="intro-p1" data-block>You need a pencil.</p>'),
  vectors,
  short('sec-lines', '2.1', 'Lines through the origin', 'lines-p1', '<p id="lines-p1" data-block>All multiples of <span class="bk-fx">\\vvec</span> lie on one line.</p>'),
  short('sec-symbols', '', 'List of symbols', 'symbols-p1', '<p id="symbols-p1" data-block><span class="bk-fx">\\vvec</span> is a vector.</p>'),
];

/** Every file of the library by its address, as the CDN would serve it. */
export const testFiles: Record<string, unknown> = {
  '/content/books/index.json': testIndex,
  [`/content/books/made-up/${entry.edition}/book.json`]: testBook,
  [`/content/books/made-up/${entry.edition}/search.json`]: testSearch,
  ...Object.fromEntries(testSections.map((s) => [`/content/books/made-up/${entry.edition}/sections/${s.id}.json`, s])),
};
