import sharp from 'sharp';
import { expect, it } from 'vitest';
import { cleanSvg, convertImage } from '../src/image.js';

const svg = (inner: string, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink" viewBox="0 0 20.4 10"${more}>${inner}</svg>`;

it('keeps what draws and drops the rest', () => {
  const out = cleanSvg(svg('\n  <!-- c --><g data-semantic-id="1" fill="red"><use x:href="#a"/></g>\n  <text x="1">a b</text>'), true);
  expect(out).toEqual({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20.4 10"><g fill="red"><use href="#a"/></g><text x="1">a b</text></svg>\n',
    width: 20,
    height: 10,
  });
  expect(cleanSvg(out.svg, true)).toEqual(out);
});

it('gives a drawing our look and leaves every place as it is', () => {
  const look = (inner: string, more = '') => cleanSvg(svg(inner, more)).svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\n$/, '');
  expect(cleanSvg(svg('<text>a</text>', ' style="vertical-align: middle;"')).svg).toContain('style="vertical-align: middle; background: #f6f7fc" fill="#1e2335"><text>a</text>');
  // Lines and areas of one colour differ, in an attribute as in a style.
  expect(look('<g stroke="red" fill="#ff8080"/><g style="stroke: red; fill: none"/>')).toBe('<g stroke="#d63a50" fill="#ec94a3"/><g style="stroke: #d63a50; fill: none"/>');
  // Axes are softer than the author's other black lines.
  expect(look('<g id="a-axes" stroke="black" stroke-width="2"><line x1="1" stroke="black"/></g><line stroke="black" stroke-width="2"/>')).toBe(
    '<g id="a-axes" stroke="#414a68" stroke-width="1.5"><line x1="1" stroke="#414a68"/></g><line stroke="#1e2335" stroke-width="2"/>',
  );
  // The grid is pale, a line with a name is not.
  expect(look('<line id="a-__line-1" stroke="#ccc"/><line id="a-span" stroke="#ccc"/>')).toBe('<line id="a-__line-1" stroke="#d5dbea"/><line id="a-span" stroke="#838daa"/>');
  // The line around the picture is soft, and a shape with a name is not, in the same place.
  const clip = '<clipPath><rect x="1" y="2" width="3" height="4"/></clipPath>';
  const box = (id: string, colour: string) => `<path id="${id}" d="M 1 2 L 4 2 L 4 6 L 1 6 Z" stroke="${colour}" fill="none"/>`;
  expect(look(clip + box('a-__path-1', 'black') + box('a-plate', 'black'))).toBe(clip + box('a-__path-1', '#c3cbdf') + box('a-plate', '#1e2335'));
  expect(() => look('<g fill="teal"/>')).toThrow('the fill colour teal is not known');
  expect(() => look('<g style="stroke: teal"/>')).toThrow('the stroke colour teal is not known');
});

it('makes an arrow larger around its tip', () => {
  const head = (id: string) => cleanSvg(svg(`<marker id="${id}" markerWidth="20" markerHeight="10" refX="15" refY="5"/><line stroke-width="3" marker-end="url(#${id})"/>`)).svg;
  // The tip stood 5 behind the end of the line, and 4 in units that are 1.25 as large is still 5.
  expect(head('a-arrow-head-end-1')).toContain('markerWidth="25" markerHeight="12.5" refX="16" refY="5" viewBox="0 0 20 10"/><line stroke-width="3.75"');
  expect(head('a-arrow-head-start-1')).toContain('markerWidth="25" markerHeight="12.5" refX="12"');
  expect(head('a-arrow-head-mid-1')).toContain('markerWidth="20" markerHeight="10" refX="15" refY="5"/>');
});

it.each([
  ['a script', svg('<script>1</script>'), '<script> is not allowed'],
  ['HTML inside', svg('<foreignObject/>'), '<foreignObject> is not allowed'],
  ['an event', svg('<g onload="x"/>'), 'the attribute onload is not allowed'],
  ['an outside address', svg('<use x:href="https://example.org/a.svg#b"/>'), 'is not allowed'],
  ['an outside address in a colour', svg('<g fill="url(https://example.org/a)"/>'), 'is not allowed'],
  ['an outside address in a style', svg('<g style="fill: url(https://example.org/a)"/>'), 'is not allowed'],
  ['another style', svg('<g style="behavior: x"/>'), 'the style behavior: x is not allowed'],
  ['an address behind a CSS escape', svg('<g style="fill: \\75 rl(https://example.org/a)"/>'), 'a backslash in style'],
  ['an entity', `<!DOCTYPE svg [<!ENTITY a "b">]>${svg('')}`, 'a document type'],
  ['broken XML', '<svg><g></svg>', 'SVG:'],
  ['another file', '<html/>', 'not an SVG image'],
  ['no size', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'no size'],
])('refuses %s', (_, source, message) => {
  expect(() => cleanSvg(source)).toThrow(message);
});

it('stores a PNG without loss and refuses other types', async () => {
  const raw = Buffer.from([1, 2, 3, 0, 4, 5, 6, 255]);
  const png = await sharp(raw, { raw: { width: 2, height: 1, channels: 4 } }).png().toBuffer();
  const out = await convertImage('a.png', png);
  expect(out).toMatchObject({ name: 'a.webp', width: 2, height: 1 });
  expect(await sharp(out.bytes).raw().toBuffer()).toEqual(raw);
  await expect(convertImage('a.gif', await sharp(png).gif().toBuffer())).rejects.toThrow('images of type gif');
});
