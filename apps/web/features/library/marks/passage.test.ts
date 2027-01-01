// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { testSections } from '../test-book';
import { FORMULA, MAX_QUOTE, locate, passageOf, quoteNodes, quoteOf, rangeOf, type Passage } from './passage';

const html = testSections.find((s) => s.id === 'sec-vectors')?.html ?? '';
const section = (inner: string) => {
  const text = document.createElement('div');
  text.innerHTML = inner;
  document.body.replaceChildren(text);
  return text;
};
let text: HTMLElement;
beforeEach(() => void (text = section(html)));

const nodeOf = (id: string, part: string) => {
  const walk = document.createTreeWalker(document.getElementById(id) as Node, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (n.data.includes(part)) return { node: n, at: n.data.indexOf(part) };
  throw new Error(`no "${part}" in ${id}`);
};
/** What a student selects, from the first letter of `from` to the last one of `to`. */
const select = (id: string, from: string, id2: string, to: string) => {
  const [a, b] = [nodeOf(id, from), nodeOf(id2, to)];
  const range = document.createRange();
  range.setStart(a.node, a.at);
  range.setEnd(b.node, b.at + to.length);
  return passageOf(text, range);
};
const quote = (p: Passage | undefined) => p && quoteOf(text, p);

describe('what is selected', () => {
  it('grows to whole words and whole formulas', () => {
    const p = select('p1', 'ector', 'p1', 'a dir');
    expect(p).toEqual({ startBlock: 'p1', startOffset: 2, endBlock: 'p1', endOffset: 39 });
    expect(quote(p)).toBe(`vector ${FORMULA} has a length and a direction`);
    expect(quote(select('p1', 'vvec', 'p1', 'vvec'))).toBe(FORMULA);
  });
  it('keeps a word with an apostrophe or a hyphen whole', () => {
    text = section('<p id="a" data-block>The author’s well-known rule.</p>');
    expect(quote(select('a', 'uth', 'a', 'kno'))).toBe('author’s well-known');
  });
  it('goes over paragraphs, a formula on its own line, a box and a list', () => {
    expect(quote(select('p2', 'Another', 'def-multiple-p1', 'multiple'))).toBe(`Another Book.\n${FORMULA}\nA multiple`);
    expect(quote(select('act-1-a-p1', 'vectors', 'act-1-a-li2', 'vvec'))).toBe(`vectors.\n${FORMULA}\n${FORMULA}`);
  });
  it('leaves out the edges that are not text of the book', () => {
    const range = document.createRange();
    range.setStart(document.body, 0);
    range.setEnd(nodeOf('p1', 'vector').node, 8);
    expect(quote(passageOf(text, range))).toBe('A vector');
    range.selectNodeContents(nodeOf('def-multiple', 'Definition').node);
    expect(passageOf(text, range)).toBeUndefined();
    range.selectNode(text);
    expect(passageOf(text, range)).toBeUndefined();
  });
  it('counts characters as the contract does, and not the button of the block', () => {
    text = section('<p id="a" data-block>𝑥 and 🙂 smile<button class="qm-block-button">x</button></p>');
    const p = select('a', 'smile', 'a', 'smile');
    expect(p).toMatchObject({ startOffset: 8, endOffset: 13 });
    expect(rangeOf(text, p as Passage)?.toString()).toBe('smile');
  });
  it('cuts a long quote, and keeps the place', () => {
    text = section(`<p id="a" data-block>${'word '.repeat(300)}end</p>`);
    const p = select('a', 'word', 'a', 'end') as Passage;
    expect(p.endOffset).toBe(1503);
    expect([...quoteOf(text, p)]).toHaveLength(MAX_QUOTE);
  });
  it('gives the formulas as elements for a list', () => {
    const nodes = quoteNodes(text, select('p1', 'A vector', 'p1', 'has') as Passage);
    expect(nodes.map((n) => (typeof n === 'string' ? n : n.className))).toEqual(['A vector ', 'bk-fx', ' has']);
  });
});

describe('a mark in a section', () => {
  const mark = (p: Passage | undefined) => ({ ...(p as Passage), quote: quote(p) ?? '', edition: 'old' });
  it('stands where it was in the same edition', () => {
    const p = select('p1', 'length', 'p2', 'Compare');
    expect(locate(text, mark(p), 'old')).toEqual(p);
    expect(locate(text, { ...mark(p), endOffset: 9999 }, 'old')).toBeUndefined();
    expect(locate(text, { ...mark(p), endBlock: 'p1', endOffset: 3 }, 'old')).toBeUndefined();
  });
  const paragraphs = (...all: string[]) => section(all.map((t, i) => `<p id="s-${i + 1}" data-block>${t}</p>`).join(''));
  it('is found by its quote in another edition, where the same ID can be another paragraph', () => {
    text = paragraphs('The rule holds here.', 'A proof of it follows.');
    const old = mark(select('s-1', 'rule', 's-2', 'proof'));
    text = paragraphs('A new first paragraph.', 'Now, the rule holds here.', 'A proof of it follows.');
    expect(locate(text, old, 'new')).toEqual({ startBlock: 's-2', startOffset: 9, endBlock: 's-3', endOffset: 7 });
  });
  it('is not put on other words when its own are gone, or stand in two places', () => {
    text = paragraphs('One.', 'This long enough quote.', 'Two.');
    const old = mark(select('s-2', 'This', 's-2', 'quote'));
    expect(locate(paragraphs('One.', 'This quote.', 'Two.'), old, 'new')).toBeUndefined();
    expect(locate(paragraphs('This long enough quote.', 'New.', 'This long enough quote.'), old, 'new')).toBeUndefined();
    expect(locate(paragraphs('New.', 'New.', 'This long enough quote.', 'New.', 'New.', 'This long enough quote.'), old, 'new')).toBeUndefined();
    // Also when one of them is at the old place.
    expect(locate(paragraphs('One.', 'This long enough quote.', 'This long enough quote.'), old, 'new')).toBeUndefined();
    // A part of another word is no place.
    expect(locate(paragraphs('A subset.', 'The settings.', 'One set here.'), { ...old, quote: 'set' }, 'new')).toMatchObject({ startBlock: 's-3', startOffset: 4 });
    expect(locate(paragraphs('New.', 'New.', 'A set.', 'New.', 'A set.'), { ...old, quote: 'set' }, 'new')).toBeUndefined();
    expect(locate(paragraphs('New.', 'The setting.'), { ...old, quote: 'set' }, 'new')).toBeUndefined();
  });
  it('is not trusted when it is only formulas', () => {
    text = paragraphs('<span class="bk-fx">a</span>');
    const old = { startBlock: 's-1', startOffset: 0, endBlock: 's-1', endOffset: 1, quote: FORMULA, edition: 'old' };
    expect(locate(text, old, 'old')).toBeDefined();
    expect(locate(text, old, 'new')).toBeUndefined();
  });
  it('keeps its whole length when the quote is only its beginning', () => {
    const long = Array.from({ length: 300 }, (_, i) => `n${i}`).join(' ');
    text = paragraphs(long);
    const old = mark(select('s-1', 'n0', 's-1', 'n299'));
    expect(locate(paragraphs('New.', long), old, 'new')).toEqual({ startBlock: 's-2', startOffset: 0, endBlock: 's-2', endOffset: long.length });
  });
});
