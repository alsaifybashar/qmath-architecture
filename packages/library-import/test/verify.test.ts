import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { cleanSvg } from '../src/image.js';
import { differences, drawingDifference, verifyBook, verifyImages } from '../src/verify.js';
import { config as plain } from './page.js';

const XML = `<book xml:id="book"><macros>\\newcommand{\\vvec}{{\\mathbf v}}</macros><title>Test</title><chapter xml:id="chap1"><title>First</title><section xml:id="sec-a" xmlns:xi="http://www.w3.org/2001/XInclude"><title>Vectors</title>
<p>Let <m>x \\lt 2</m>. See <xref ref="def-a"/>.<idx>let</idx></p>
<definition xml:id="def-a"><statement><p>A <term>vector</term>: <md>\\left[1 \\amp 2\\right]</md></p></statement></definition>
<figure xml:id="fig-a"><caption>A plot of <m>\\lambda_1\\vvec</m>, <url href="http://old.example/">source</url>, <xref ref="def-a" text="custom">vectors</xref></caption><image><shortdescription>Short</shortdescription><description><p>Long</p></description><prefigure xmlns="https://prefigure.org" label="pf-a"><annotations text="A"/></prefigure></image></figure>
<xi:include href="exercises.xml"/>
</section></chapter></book>`;
const EXERCISES = `<exercises><exercise component="other"><statement><p>Not here</p></statement></exercise><exercise><statement><p><ol marker="a."><li><p>Find x.</p></li></ol></p><sage><input>
  if a:
    b
</input></sage><sage xml:id="sage-b"/></statement><answer><p>42</p></answer></exercise></exercises>`;
const HTML =
  '<p id="sec-a-2" data-block>Let <span class="bk-fx">x \\lt 2\\text{.}</span> See <a href="/library/test-book/sec-a#def-a">Definition 1.1.1</a>.</p>' +
  '<div class="bk-box" data-kind="definition" id="def-a"><p class="bk-box-title">Definition 1.1.1.</p><p id="b" data-block>A <strong>vector</strong>:</p><div class="bk-fx bk-display" id="c" data-block>\\left[1 \\amp 2\\right]</div></div>' +
  '<figure class="bk-figure" id="fig-a"><img src="images/pf-a.svg" alt="A" width="1" height="1"><details class="bk-more"><summary>Description of the figure</summary><p id="d" data-block>Long</p></details><figcaption id="fig-a.1" data-block>Figure 1.1.2. A plot of <span class="bk-fx">\\lambda_1\\vvec</span>, <a href="https://old.example/" rel="noreferrer">source</a>, <a href="/library/test-book/sec-a#def-a">vectors</a></figcaption></figure>' +
  '<section class="bk-section" id="ex"><h2>1.1.1 Exercises</h2><div class="bk-box" data-kind="exercise" id="ex-1"><p class="bk-box-title">1.</p><ol type="a"><li><p id="e" data-block>Find x.</p></li></ol><pre class="bk-code" id="f" data-block>if a:\n  b</pre><p class="bk-cell"><a href="https://example.org/sec-a.html#sage-b" rel="noreferrer">Empty Sage cell</a></p></div></section>';

const CAPTION = 'A plot of λ₁v, source, vectors';
const config: Config = { ...plain, macros: { '\\arraystretch': '1.3' } };
const MACROS = { '\\vvec': '{\\mathbf v}', '\\lt': '<', '\\gt': '>', '\\amp': '&', '\\arraystretch': '1.3' };

let folder = '';
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'library-'));
  mkdirSync(join(folder, 'sections'));
  writeFileSync(join(folder, 'book.xml'), XML);
  writeFileSync(join(folder, 'exercises.xml'), EXERCISES);
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

const write = (html: string, { caption = CAPTION, macros = MACROS, number = '1.1' }: { caption?: string; macros?: Record<string, string>; number?: string } = {}) => {
  writeFileSync(join(folder, 'book.json'), JSON.stringify({ macros }));
  writeFileSync(join(folder, 'sections', 'sec-a.json'), JSON.stringify({ id: 'sec-a', number, title: 'Vectors', html, figures: [{ id: 'fig-a', number: '1.1.2', caption }] }));
};
const verify = (html: string, more?: Parameters<typeof write>[1]): { ok: boolean; lines: string } => {
  write(html, more);
  const lines: string[] = [];
  return { ok: verifyBook(config, folder, folder, (line) => lines.push(line), []), lines: lines.join('\n') };
};

it('finds no difference between the source and the same text', () => {
  expect(verify(HTML)).toEqual({ ok: true, lines: expect.stringContaining('formulas 3/3, images 1/1, empty cells 1/1, exercises 1/1, other boxes 1/1, 0 differences') as string });
});

it.each([
  ['a word', 'Find x', 'Find y'],
  ['a sign in a formula', 'x \\lt 2', 'x \\gt 2'],
  ['a number in a matrix', '1 \\amp 2', '1 \\amp 3'],
  ['a missing formula', '<div class="bk-fx bk-display" id="c" data-block>\\left[1 \\amp 2\\right]</div>', ''],
  ['another image', 'pf-a.svg', 'pf-b.svg'],
  ['another box', '>Definition 1.1.1.<', '>Theorem 1.1.1.<'],
  ['other marks of a list', 'type="a"', 'type="1"'],
  ['another target of a link', '#def-a"', '#fig-a"'],
  ['another address', 'old.example/"', 'new.example/"'],
  ['another target of a link with its own words', '#def-a">vectors', '#fig-a">vectors'],
  ['the indentation of code', '\n  b', '\nb'],
  ['the number of a box', '>Definition 1.1.1.<', '>Definition 1.1.3.<'],
  ['the number of a figure', 'Figure 1.1.2.', 'Figure 1.1.1.'],
  ['the number of a part', '1.1.1 Exercises', '1.1.2 Exercises'],
  ['the number of an exercise', '>1.<', '>2.<'],
  ['another text in place of an image', 'alt="A"', 'alt="B"'],
  ['a lost empty cell', /<p class="bk-cell">.*?<\/p>/.exec(HTML)?.[0] ?? '?', ''],
  ['another target of an empty cell', '#sage-b', '#ex-1'],
  ['an answer', 'Find x.', 'Find x. 42'],
  ['a lost emphasis', '<strong>vector</strong>', 'vector'],
  ['another caption', 'A plot', 'The plot'],
])('sees %s', (_, from, to) => {
  expect(HTML).toContain(from);
  expect(verify(HTML.replace(from, to)).ok).toBe(false);
});

it.each([
  ['a word in a listed caption', { caption: 'A plot of λ₁v, sources, vectors' }],
  ['a formula in a listed caption', { caption: 'A plot of λ₂v, source, vectors' }],
  ['a changed macro', { macros: { ...MACROS, '\\vvec': '{\\mathbf w}' } }],
  ['a lost macro', { macros: { '\\vvec': '{\\mathbf v}' } }],
  ['a macro that is too many', { macros: { ...MACROS, '\\x': 'y' } }],
  ['another number of a section', { number: '1.2' }],
])('sees %s', (_, more) => {
  expect(verify(HTML, more).ok).toBe(false);
});

it.each(['introduction', 'conclusion'])('sees a missing %s of a chapter', (name) => {
  writeFileSync(join(folder, 'book.xml'), XML.replace('</chapter>', `<${name}><p>More</p></${name}></chapter>`));
  expect(verify(HTML)).toEqual({ ok: false, lines: expect.stringContaining(`${name}: in the source and not in the book`) as string });
});

it('knows the pictures that are left out or come from others', () => {
  const credit = { title: 'Flower', url: 'https://example.org/b', creator: 'B. Maker', licence: { name: 'CC BY 4.0', url: 'https://example.org/l' }, note: 'made smaller' };
  writeFileSync(join(folder, 'book.xml'), XML.replace('<xi:include', '<p xml:id="p-a"><image xml:id="im-a" source="images/a.jpg"/><image source="images/b.jpg"><shortdescription>B</shortdescription></image></p><xi:include'));
  const pictures = { 'external/images/a.jpg': { removed: true as const, reason: 'x' }, 'external/images/b.jpg': { reason: 'y', credit } };
  const link = '<p id="k" data-block><a href="https://example.org/sec-a.html#im-a" rel="noreferrer">Picture on the author’s page</a></p>';
  const shown = '<img src="images/b.jpg" alt="B" width="1" height="1"><p id="l" data-block>Picture: <a href="https://example.org/b">Flower</a> by B. Maker, <a href="https://example.org/l">CC BY 4.0</a>, made smaller</p>';
  const ok = (more: string) => {
    write(HTML.replace('<section', `${more}<section`));
    return verifyBook({ ...config, pictures }, folder, folder, () => undefined, []);
  };
  expect([link + shown, shown, link + shown.replace('B. Maker', 'C. Maker'), link.replace('#im-a', '#def-a') + shown].map(ok)).toEqual([true, false, false, false]);
});

it('compares each image with the author’s file', async () => {
  const files = join(folder, 'files');
  mkdirSync(join(folder, 'images'));
  mkdirSync(files);
  const png = await sharp({ create: { width: 2, height: 1, channels: 3, background: 'red' } }).png().toBuffer();
  writeFileSync(join(files, 'a-diagcess.svg'), '<svg xmlns:x="y" data-a="1"><g fill="red" id="a"/><!-- c --><text>a b</text></svg>');
  writeFileSync(join(files, 'e.svg'), '<svg><g fill="red"/></svg>');
  writeFileSync(join(folder, 'images', 'e.svg'), '<svg><g fill="red"></g></svg>');
  writeFileSync(join(files, 'b.jpg'), 'b');
  writeFileSync(join(files, 'c.png'), png);
  const same = async (svg: string, jpg: string, color: string, more?: string) => {
    writeFileSync(join(folder, 'images', 'a.svg'), svg);
    writeFileSync(join(folder, 'images', 'b.jpg'), jpg);
    writeFileSync(join(folder, 'images', 'c.webp'), await sharp({ create: { width: 2, height: 1, channels: 3, background: color } }).webp({ lossless: true }).toBuffer());
    if (more) writeFileSync(join(folder, 'images', more), 'x');
    return verifyImages({ pictures: {}, dataColours: { 'e.svg': 'its colours are data' } }, folder, files, () => undefined);
  };
  const svg = '<svg style="background: #f6f7fc" fill="#1e2335"><g id="a" fill="#d63a50"></g><text>a b</text></svg>';
  expect(await same(svg, 'b', 'red')).toBe(true);
  expect(await same(svg.replace('#d63a50', '#2f5bea'), 'b', 'red')).toBe(false);
  expect(await same(svg, 'c', 'red')).toBe(false);
  expect(await same(svg, 'b', 'blue')).toBe(false);
  writeFileSync(join(folder, 'images', 'e.svg'), '<svg><g fill="#d63a50"></g></svg>');
  expect(await same(svg, 'b', 'red')).toBe(false);
  writeFileSync(join(folder, 'images', 'e.svg'), '<svg><g fill="red"></g></svg>');
  expect(await same(svg, 'b', 'red', 'd.jpg')).toBe(false);
});

describe('a drawing in our look', () => {
  const author =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><marker id="a-arrow-head-end-1" markerUnits="userSpaceOnUse" markerWidth="20" markerHeight="10" refX="15" refY="5"><path fill="blue" d="M 0 0"/></marker>' +
    '<g id="a-axes" stroke="black" stroke-width="2"><line x1="1" x2="20"/></g><line id="a-v" stroke="blue" stroke-width="3" marker-end="url(#a-arrow-head-end-1)"/>' +
    '<path d="M 1 2 L 3 4" stroke="red" fill="#ff8080"/><g style="stroke: orange"/><text x="5">-2</text></svg>';
  const mine = cleanSvg(author).svg;

  it('is the author’s', () => {
    expect(mine).not.toBe(author);
    expect(drawingDifference(mine, author)).toBeUndefined();
  });

  it.each([
    ['another coordinate', 'x2="20"', 'x2="21"', 'x2 is 21, not 20'],
    ['another point of a shape', 'L 3 4', 'L 3 5', 'd is M 1 2 L 3 5'],
    ['another number', '>-2<', '>2<', 'now <text> "2"'],
    ['a label at another place', '<text x="5"', '<text x="6"', 'x is 6, not 5'],
    ['a missing element', '<g style="stroke: #b85c00"/>', '', 'elements for'],
    ['a colour with another name', 'stroke="#d63a50"', 'stroke="#2f5bea"', 'stroke is #2f5bea, not #d63a50'],
    ['a colour with another name in a style', 'stroke: #b85c00', 'stroke: #d63a50', 'style stroke is #d63a50'],
    ['two colours that became one', 'fill="#f09fad"', 'fill="#d63a50"', 'fill is #d63a50, not #f09fad'],
    ['a colour that was added', '<text x="5"', '<text fill="#d63a50" x="5"', 'fill is #d63a50, not undefined'],
    ['an axis as dark as a line', 'stroke="#414a68"', 'stroke="#1e2335"', 'stroke is #1e2335'],
    ['a line of another width', 'stroke-width="3.75"', 'stroke-width="6"', 'stroke-width is 6'],
    ['an arrow that ends at another place', 'refX="16"', 'refX="15"', 'the head of the arrow is at another place'],
  ])('finds %s', (_, from, to, message) => {
    expect(mine).toContain(from);
    expect(drawingDifference(mine.replace(from, to), author)).toContain(message);
  });

  it('finds two colours of the author that our table makes one, and a colour that is not in it', () => {
    const both = (a: string, b: string) => drawingDifference(`<svg fill="#1e2335" style="background: #f6f7fc"><g stroke="#838daa"/><g stroke="#838daa"/></svg>`, `<svg><g stroke="${a}"/><g stroke="${b}"/></svg>`);
    expect(both('#aaa', '#aaa')).toBeUndefined();
    expect(both('#aaa', '#b3b3b3')).toContain('#aaaaaa and #b3b3b3 have become one colour');
    expect(both('teal', '#aaa')).toContain('the stroke teal is not in the table');
    const areas = `<svg fill="#1e2335" style="background: #f6f7fc"><g fill="#f09fad"/><g fill="#f09fad"/></svg>`;
    expect(drawingDifference(areas, '<svg><g fill="#ff8080"/><g fill="#f77"/></svg>')).toContain('#ff8080 and #ff7777 have become one colour');
    expect(drawingDifference('<svg fill="#1e2335" style="background: #f6f7fc"><g stroke="#626c8a"/><g fill="#626c8a"/></svg>', '<svg><g stroke="#777"/><g fill="#808080"/></svg>')).toContain('have become one colour');
  });

  it('finds a slanted grid that became pale, and refuses a marker in other units', () => {
    const grid = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><g id="a-grid" stroke="#ccc" stroke-width="1"><line x1="1" y1="1" x2="5" y2="6"/></g></svg>';
    const ours = cleanSvg(grid).svg;
    expect(drawingDifference(ours, grid)).toBeUndefined();
    expect(drawingDifference(ours.replace('#838daa', '#d5dbea'), grid)).toContain('stroke is #d5dbea, not #838daa');
    expect(drawingDifference(mine, author.replace(' markerUnits="userSpaceOnUse"', ''))).toContain('a marker in other units');
    expect(drawingDifference(mine, author.replace('<marker', '<marker viewBox="0 0 9 9"'))).toContain('a marker in other units');
  });
});

it('sees a missing section and another title', () => {
  writeFileSync(join(folder, 'book.xml'), XML.replace('</chapter>', '<section xml:id="sec-b"><title>More</title></section></chapter>').replace('Vectors', 'Vector'));
  expect(verify(HTML)).toEqual({ ok: false, lines: expect.stringMatching(/sec-b: in the source and not in the book[^]*sec-a: the title is Vectors/) as string });
});

it('sees a reason that is not needed', () => {
  write(HTML);
  expect(verifyBook(config, folder, folder, () => undefined, [{ section: 'sec-a', expected: 'a', found: 'b', reason: 'c' }])).toBe(false);
});

it('stops at source that it does not know', () => {
  writeFileSync(join(folder, 'exercises.xml'), '<exercises><webwork>x</webwork></exercises>');
  expect(() => verify(HTML)).toThrow('The source has <webwork>');
});

it('goes on after a difference', () => {
  expect(differences(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['a', 'x', 'c', 'd', 'e', 'f'])).toEqual([
    { expected: 'b', found: 'x' },
    { expected: 'g', found: '' },
  ]);
});
