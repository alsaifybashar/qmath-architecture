import { expect, it } from 'vitest';
import { checkHtml } from '../src/check.js';

const p = (inner: string) => `<p id="a" data-block>${inner}</p>`;

it('lists the blocks, links, images and formulas', () => {
  expect(checkHtml(`${p('x <span class="bk-fx">a &lt; b</span> <a href="/library/b/s#a">s</a>')}<img src="images/a.svg" alt="A" width="1" height="2">`)).toEqual({
    blocks: ['a'],
    ids: ['a'],
    links: ['/library/b/s#a'],
    images: [{ src: 'images/a.svg', width: '1', height: '2' }],
    formulas: [{ tex: 'a < b', display: false }],
  });
});

it.each([
  ['a script', '<script>1</script>', '<script> is not allowed'],
  ['a class that format.md does not have', '<div class="other"></div>', '<div.other> is not allowed'],
  ['a style', '<p id="a" data-block style="color:red">x</p>', 'has the attribute style'],
  ['an event', '<p id="a" data-block onclick="x">x</p>', 'has the attribute onclick'],
  ['http', p('<a href="http://example.org" rel="noreferrer">x</a>'), 'is not allowed'],
  ['a script address', p('<a href="javascript:x" rel="noreferrer">x</a>'), 'is not allowed'],
  ['an outside link without rel', p('<a href="https://example.org">x</a>'), 'is not allowed'],
  ['an image from outside', '<img src="https://example.org/a.svg" alt="A" width="1" height="1">', 'is not allowed'],
  ['an image without a size', '<img src="images/a.svg" alt="A">', 'without width'],
  ['an image without a description', '<img src="images/a.svg" alt="" width="1" height="1">', 'has no description'],
  ['an ID twice', p('x') + p('y'), 'is there twice'],
  ['a block in a block', '<li id="a" data-block>x<p id="b" data-block>y</p></li>', 'inside the block a'],
  ['an empty block', p(' '), 'is empty'],
  ['text outside a block', '<blockquote>x</blockquote>', 'text outside a block'],
  ['nesting that a browser repairs', '<p id="a" data-block>x<div>y</div></p>', 'HTML:'],
  ['a box without a title', '<div class="bk-box" data-kind="note" id="a"></div>', 'does not start with its title'],
  ['a box of another kind', '<div class="bk-box" data-kind="tip" id="a"><p class="bk-box-title">x</p></div>', 'of the kind tip'],
  ['a part without a heading', '<section class="bk-section" id="a"></section>', 'does not start with a heading'],
  ['a table that cannot scroll', '<table><tbody></tbody></table>', 'cannot scroll'],
  ['an element in a formula', p('<span class="bk-fx">x<em>y</em></span>'), 'an element inside a formula'],
  ['a number in parentheses', '<div class="bk-fx bk-display" id="a" data-block data-number="(1.1)">x</div>', 'the number (1.1) has a wrong form'],
  ['an empty cell without its link', '<p class="bk-cell">x</p>', 'an empty cell that is not one link'],
  ['an empty cell with a link inside the book', '<p class="bk-cell"><a href="/library/b/s">x</a></p>', 'an empty cell that is not one link'],
  ['nothing', '', 'no content'],
])('refuses %s', (_, html, message) => {
  expect(() => checkHtml(html)).toThrow(message);
});
