import sharp from 'sharp';
import { expect, it } from 'vitest';
import { cleanSvg, convertImage } from '../src/image.js';

const svg = (inner: string, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink" viewBox="0 0 20.4 10"${more}>${inner}</svg>`;

it('keeps what draws and drops the rest', () => {
  const out = cleanSvg(svg('\n  <!-- c --><g data-semantic-id="1" fill="red"><use x:href="#a"/></g>\n  <text x="1">a b</text>'));
  expect(out).toEqual({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20.4 10"><g fill="red"><use href="#a"/></g><text x="1">a b</text></svg>\n',
    width: 20,
    height: 10,
  });
  expect(cleanSvg(out.svg)).toEqual(out);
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
