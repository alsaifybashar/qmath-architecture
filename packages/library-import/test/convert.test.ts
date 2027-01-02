import { expect, it } from 'vitest';
import { convertBook, withBook } from '../src/book.js';
import type { Config } from '../src/config.js';
import type { Section } from '../src/schema.js';
import { chapter, config, index, image, input, pages, text } from './page.js';

const convert = (content: string, more = {}) => convertBook(input(content, more));
const section = (content: string) => JSON.parse(String(convert(content).files.get('sections/sec-a.json'))) as Section;
const math = (tex: string) => `<span class="process-math">\\(${tex}\\)</span>`;
const row = (tex: string, id: string) => `<div class="displaymath process-math" id="${id}">\n\\begin{equation*}\n${tex}\n\\end{equation*}\n</div>`;
const drawing = '<div class="image-box" style="width: 50%;"><div class="ChemAccess-element" data-src="generated/a-diagcess.svg" data-cml="generated/a.xml"></div></div>';
const figure = (inside: string) =>
  `<figure class="figure figure-like" id="fig-a">${inside}<figcaption><span class="type">Figure</span> <span class="codenumber">1.1.1<span class="period heading-divison-mark heading-divison-mark__period">.</span></span> A ${math('\\vvec')}</figcaption></figure>`;

it('keeps the text, the formulas as TeX and the author’s IDs', () => {
  expect(section(text(`The  vector\n${math('\\vvec &lt; 2')} is <em class="emphasis"> new </em> <dfn class="terminology">here</dfn>.`))).toMatchObject({
    number: '1.1',
    title: 'Vectors',
    html: '<p id="sec-a-1" data-block>The vector <span class="bk-fx">\\vvec &lt; 2</span> is <em>new </em><strong>here</strong>.</p>',
    blocks: ['sec-a-1'],
  });
});

it('divides a paragraph with formulas and lists into blocks', () => {
  const list = '<ol class="lower-alpha" style="list-style: ptx-marker-1;" id="sec-a-1-2"><li id="li-a"><div class="para" id="li-a-1">One</div></li></ol>';
  const { html, blocks } = section(
    `<div class="para logical" id="sec-a-1"><div class="para">First</div>${row('x=1', 'sec-a-1-1')}<div class="para">Then</div>${list}</div>${text('See <a class="xref" href="sec-a.html#li-a">Item a</a> and <a class="internal" href="chap1.html">Chapter 1</a>', 'sec-a-2')}`,
  );
  expect(html).toBe(
    '<p id="sec-a-1" data-block>First</p><div class="bk-fx bk-display" id="sec-a-1-1" data-block>x=1</div><p id="sec-a-1.1" data-block>Then</p><ol type="a"><li><p id="li-a-1" data-block>One</p></li></ol>' +
      '<p id="sec-a-2" data-block>See <a href="/library/test-book/sec-a#li-a-1">Item a</a> and <a href="/library/test-book/sec-a">Chapter 1</a></p>',
  );
  expect(blocks).toEqual(['sec-a-1', 'sec-a-1-1', 'sec-a-1.1', 'li-a-1', 'sec-a-2']);
});

it('keeps boxes, figures, code and footnotes', () => {
  const { html, figures } = section(
    `${text('One<details class="ptx-footnote" id="note"><summary class="ptx-footnote__number" title="Footnote 1.1.1"><sup> 1 </sup></summary><div class="ptx-footnote__contents" id="note">Two</div></details>.')}
    <article class="definition definition-like" id="def-a"><h3 class="heading"><span class="type">Definition</span> <span class="codenumber">1.1.2</span><span class="period heading-divison-mark heading-divison-mark__period">.</span></h3></article>${figure(drawing)}
    <div class="ptx-sagecell sagecell-sage" id="sage-a"><script type="text/x-sage">if a < 1:\n    b\n</script></div><div class="ptx-sagecell sagecell-sage" id="sage-b"><script type="text/x-sage">\n</script></div>`,
  );
  expect(html).toBe(
    '<p id="sec-a-1" data-block>One<sup><a href="/library/test-book/sec-a#note">1</a></sup>.</p><details class="bk-more"><summary>Footnote 1.1.1</summary><p id="note" data-block>Two</p></details>' +
      '<div class="bk-box" data-kind="definition" id="def-a"><p class="bk-box-title">Definition 1.1.2.</p></div><figure class="bk-figure" id="fig-a"><img src="images/a.svg" alt="A vector" width="300" height="150">' +
      '<figcaption id="fig-a.1" data-block>Figure 1.1.1. A <span class="bk-fx">\\vvec</span></figcaption></figure><pre class="bk-code" id="sage-a" data-block>if a &lt; 1:\n    b</pre>' +
      '<p class="bk-cell"><a href="https://example.org/sec-a.html#sage-b" rel="noreferrer">Calculate this on the author’s page (Sage)</a></p>',
  );
  expect(figures).toEqual([{ id: 'fig-a', number: '1.1.1', caption: 'A v' }]);
});

it('puts a link in the place of an interactive figure', () => {
  const { files, report } = convert(text('One') + figure('<div class="interactive-iframe-container"><iframe id="interactive-a" src="interactive-a-if.html" title="A diagram"></iframe></div>'));
  expect(String(files.get('sections/sec-a.json'))).toContain('<a href=\\"https://example.org/interactive-a.html\\" rel=\\"noreferrer\\">');
  expect(report.interactive).toEqual([{ section: 'sec-a', id: 'interactive-a', page: 'https://example.org/interactive-a.html', title: 'A diagram' }]);
});

const photo = '<div class="image-box" id="box-a"><img class="contained" src="external/images/b.jpg" alt="A flower"></div>';
const withPhoto = (pictures: Config['pictures']) => {
  const { files } = convert(text('One') + figure(photo), { config: { ...config, pictures }, images: new Map([['external/images/b.jpg', { ...image, name: 'b.jpg' }]]) });
  return { html: (JSON.parse(String(files.get('sections/sec-a.json'))) as Section).html, names: [...files.keys()] };
};

it('leaves out a picture that may not be copied, and keeps its figure', () => {
  const { html, names } = withPhoto({ 'external/images/b.jpg': { removed: true, reason: 'No licence.' } });
  expect(html).toContain('<figure class="bk-figure" id="fig-a"><p id="box-a.1" data-block><a href="https://example.org/sec-a.html#box-a" rel="noreferrer">Picture on the author’s page</a></p><figcaption');
  expect(names.filter((n) => n.startsWith('images/'))).toEqual([]);
});

it('names the maker of a picture with a licence of its own', () => {
  const credit = { title: 'Flower', url: 'https://example.org/b', creator: 'B. Maker', licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' }, note: 'made smaller' };
  const { html, names } = withPhoto({ 'external/images/b.jpg': { reason: 'Free.', credit } });
  expect(html).toContain('height="300"><p id="box-a.1" data-block>Picture: <a href="https://example.org/b" rel="noreferrer">Flower</a> by B. Maker, <a href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer">CC BY 4.0</a>, made smaller</p>');
  expect(names).toContain('images/b.jpg');
});

it('stops at a picture whose licence nobody has looked at', () => {
  expect(() => withPhoto({})).toThrow('nothing is known about the licence of the picture external/images/b.jpg');
});

it('keeps a space at the start of code', () => {
  expect(section(text('So <code class="code-inline tex2jax_ignore"> 1 + 1</code>')).html).toContain('So <code> 1 + 1</code>');
});

it('gives an image the size it has on the author’s page', () => {
  const row = `<div class="sidebyside" id="row"><div class="sbsrow" style="margin-left:5%;margin-right:5%;grid-template-columns:60% 30%;column-gap:10%;"><div class="sbspanel">${drawing}</div><div class="sbspanel">${drawing}</div></div></div>`;
  const { html } = section(text('One') + `<article class="activity project-like" id="act-a"><h3 class="heading"><span class="type">Activity</span></h3><ol class="lower-alpha" id="ol-a"><li id="li-a">${row}</li></ol></article>`);
  // 600 less 12 for the box and 44 for the list, 90 % for the row, 60 or 30 % for the column, half for the image.
  expect([...html.matchAll(/ width="(\d+)" height="(\d+)"/g)].map((m) => [m[1], m[2]])).toEqual([['147', '73'], ['73', '37']]);
});

it('corrects a mistyped word of the index in the search only, and stops when it is not there', () => {
  const content = text('A vector');
  const { files } = convert(content, { config: { ...config, indexWords: { vector: 'vectors' } } });
  expect(JSON.parse(String(files.get('search.json'))).entries.at(-1)).toMatchObject({ kind: 'term', text: 'vectors', anchor: 'sec-a-1' });
  expect(String(files.get('sections/sec-a.json'))).toContain('A vector<');
  expect(() => convert(content, { config: { ...config, indexWords: { gone: 'x' } } })).toThrow('The index has no "gone" to correct');
});

it('gives the same bytes for the same input', () => {
  const content = text(`One ${math('\\vvec')}`) + figure(drawing);
  expect([...convert(content).files]).toEqual([...convert(content).files]);
});

it('adds a book to the index once, in the order of the IDs', () => {
  const other = { ...config, id: 'z-book' };
  const two = withBook(JSON.parse(withBook({ books: [] }, other)), config);
  expect((JSON.parse(two) as { books: { id: string }[] }).books.map((b) => b.id)).toEqual(['test-book', 'z-book']);
  expect(withBook(JSON.parse(two), config)).toBe(two);
});

it.each([
  ['an unknown element', text('<video></video>'), 'sec-a, sec-a-1: the element <video> is not known'],
  ['an unknown class', '<article class="algorithm theorem-like" id="alg-a"></article>', 'alg-a: the element <article.algorithm.theorem-like> is not known'],
  ['a script', '<script>alert(1)</script>', 'the element <script> is not known'],
  ['a form', '<form></form>', 'the element <form> is not known'],
  ['a frame that is not a figure of the author', figure('<iframe id="interactive-a" src="https://evil.example/" title="A"></iframe>'), 'an unknown frame'],
  ['an event attribute', text('<em class="emphasis" onclick="alert(1)">One</em>'), 'unknown attribute onclick'],
  ['text outside a paragraph', 'Loose', 'text outside a paragraph: Loose'],
  ['a formula that does not render', text(math('\\frac{1}')), 'sec-a, sec-a-1: the formula \\frac{1} does not render'],
  ['an unknown command', text(math('\\unknown')), 'does not render'],
  ['a command that links', text(math('\\href{https://example.org}{x}')), 'does not render'],
  ['a numbered formula', text(math('x \\tag{1}')), 'a formula with a comment or a number'],
  ['an image in a place whose width is not known', `<article class="question example-like" id="q-a"><h3 class="heading"><span class="type">Question</span></h3>${drawing}</article>`, 'an image in <article.question.example-like>'],
  ['a missing image', figure(drawing.replace('a-diagcess', 'b-diagcess')), 'The image generated/b-diagcess.svg is missing'],
  ['a link to nothing', text('<a class="xref" href="sec-a.html#gone">x</a>'), 'a link to gone in sec-a, which is not there'],
  ['a link to a page we do not have', text('<a class="xref" href="sec-b.html">x</a>'), 'a link to sec-b, which is not a section'],
  ['a link without https', text('<a class="external" href="http://example.org/">x</a>'), 'the address http://example.org/ is not https'],
  ['a script address', text('<a class="external" href="javascript:alert(1)">x</a>'), 'is not https'],
  ['a list with other marks', '<ol class="lower-alpha" style="list-style: ptx-marker-9;" id="ol-a"><li>x</li></ol>', 'a list <ol.lower-alpha> with the marks'],
  ['a folded solution', '<details class="solution-like born-hidden-knowl" id="sol"><summary class="knowl__link">Solution.</summary><div class="solution-like knowl__content"></div></details>', 'a folded part "Solution."'],
  ['a box without a title', '<article class="theorem theorem-like" id="thm-a"><div class="para" id="p">x</div></article>', 'without an ID or a title'],
  ['a figure without a caption', '<figure class="figure figure-like" id="fig-a"></figure>', 'a figure without a caption'],
  ['an ID that is there twice', `${figure(drawing)}${figure(drawing)}`, 'the ID fig-a is there twice'],
  ['an ID of a wrong form', text('x', '1a'), 'the ID 1a has a wrong form'],
])('stops at %s', (_, content, message) => {
  expect(() => convert(text('One', 'sec-a-0') + content, { page: pages(text('One', 'sec-a-0') + content, { terms: index('sec-a.html#sec-a-0') }) })).toThrow(message);
});

it('changes http to https only where it was tried', () => {
  expect(section(text('<a class="external" href="http://old.example/a">x</a>')).html).toContain('href="https://old.example/a" rel="noreferrer"');
});

it.each([
  ['a drawing without a description', { describe: () => '' }, 'has no description'],
  ['a book without a licence', { config: { ...config, licence: undefined } }, 'licence'],
  ['a book without a source commit', { config: { ...config, source: { ...config.source, commit: 'main' } } }, 'commit'],
  ['an index term that leads nowhere', { page: pages(text('One') + figure(drawing), { terms: index('sec-a.html#gone') }) }, 'index: a link to gone'],
  ['an unknown macro', { page: pages(text('One'), { macros: '\\def\\x{1}' }) }, 'Unknown macro definition'],
  ['an introduction on the page of the chapter', { page: pages(text('One'), { first: chapter('<section class="introduction" id="chap1-2"><p>x</p></section>') }) }, 'chap1: the page of the chapter holds more than the list of its sections: <section.introduction>'],
  ['a page with two parts', { page: pages(text('One') + '</section><section id="sec-b">') }, 'sec-a: the page holds 2 parts'],
  ['a licence that nobody has read', { config: { ...config, licence: { ...config.licence, name: 'CC BY-NC 4.0' } } }, 'licence'],
])('stops at %s', (_, more, message) => {
  expect(() => convert(text('One') + figure(drawing), more)).toThrow(message);
});

// What a book written in LaTeX adds (LIB-10).
it('numbers a formula of LaTeX, folds an answer and leaves out a rule beside a figure', () => {
  const equation = '<div class="displaymath process-math" id="eq1">\n\\begin{equation}\nx=1\\tag{2}\n\\end{equation}\n</div>';
  const answer =
    '<div class="solutions"><details id="ans" class="answer solution-like born-hidden-knowl"><summary class="knowl__link"><span class="type">Answer</span><span class="period heading-divison-mark heading-divison-mark__period">.</span></summary><div class="answer solution-like knowl__content">' +
    `${text('Yes', 'ans-1')}</div></details></div>`;
  expect(section(`${text('One')}${equation}<hr class="diffyqshr">${answer}`).html).toBe(
    '<p id="sec-a-1" data-block>One</p><div class="bk-fx bk-display" id="eq1" data-block data-number="2">x=1</div><details class="bk-more"><summary>Answer</summary><p id="ans-1" data-block>Yes</p></details>',
  );
});

it('takes a drawing of LaTeX at its own size, and sends a link out of a trial to the author’s page', () => {
  const drawn = '<img class="diffyimg" style="width:215pt; height:134pt;" src="figures/a.svg" alt="A plot">';
  const out = text('See <a class="xref" href="other.html#x">there</a>', 'sec-a-2');
  const more = { config: { ...config, trial: { chapters: ['chap1'] }, drawings: /^figures\// }, images: new Map([['figures/a.svg', image]]) };
  const { files } = convert(drawn + out, { ...more, page: pages(drawn + out, { terms: index('other.html#x') }) });
  const { html } = JSON.parse(String(files.get('sections/sec-a.json'))) as Section;
  expect(html).toContain('width="287" height="143"');
  expect(html).toContain('<a href="https://example.org/other.html#x" rel="noreferrer">there</a>');
  // The index is that of the whole book: what leads out is not searched.
  expect(String(files.get('search.json'))).not.toContain('"term"');
});

it('stops at a formula that gives an argument which may be left out', () => {
  const macros = '\\newcommand{\\unit}[2][\\,]{#1\\mathrm{#2}}';
  const bad = text(math('\\unit[\\;]{m}'));
  expect(() => convert(bad, { page: pages(bad, { macros }) })).toThrow('may be left out');
});

it('puts a link in the place of an online exercise, whose text is not the author’s to give', () => {
  const online = '<div class="exercise-wrapper" data-pg="x"><p>A problem of somebody else</p></div>';
  const { html } = section(`${text('One')}<article class="exercise exercise-like" id="ex-a"><h3 class="heading"><span class="type">Exercise</span> <span class="codenumber">1.1.2</span><span class="period heading-divison-mark heading-divison-mark__period">.</span></h3>${online}</article>`);
  expect(html).toContain('<a href="https://example.org/sec-a.html#ex-a" rel="noreferrer">Online exercise on the author’s page</a>');
  expect(html).not.toContain('somebody else');
});

it('leaves the e-mail address under a preface out', () => {
  const { html } = section(`${text('One')}<cite class="attribution">A. Author<br><a class="external" href="mailto:a@example.org">a@example.org</a><br></cite>`);
  expect(html).toContain('<cite>A. Author</cite></p>');
  expect(html).not.toContain('example.org');
});

it('takes rows that say their own numbers, and stops at a row that LaTeX would number', () => {
  const rows = (second: string) => `<div class="displaymath process-math" id="m-a">\n\\begin{align}\nx=1\\tag{1.1.1}\\\\y=2${second}\n\\end{align}\n</div>`;
  expect(section(text(`One${rows('\\notag')}`)).html).toContain('\\tag{1.1.1}');
  expect(() => section(text(`One${rows('')}`))).toThrow('a row that LaTeX would number');
});
