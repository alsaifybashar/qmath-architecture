import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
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
  expect(look('<g stroke="red" fill="#ff8080"/><g style="stroke: red; fill: none"/>')).toBe('<g stroke="#d63a50" fill="#f09fad"/><g style="stroke: #d63a50; fill: none"/>');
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
  const head = (id: string) => cleanSvg(svg(`<marker id="${id}" markerUnits="userSpaceOnUse" markerWidth="20" markerHeight="10" refX="15" refY="5"/><line stroke-width="3" marker-end="url(#${id})"/>`)).svg;
  // The tip stood 5 behind the end of the line, and 4 in units that are 1.25 as large is still 5.
  expect(head('a-arrow-head-end-1')).toContain('markerWidth="25" markerHeight="12.5" refX="16" refY="5" viewBox="0 0 20 10"/><line stroke-width="3.75"');
  expect(head('a-arrow-head-start-1')).toContain('markerWidth="25" markerHeight="12.5" refX="12"');
  expect(head('a-arrow-head-mid-1')).toContain('markerWidth="20" markerHeight="10" refX="15" refY="5"/>');
  // In other units the tip would move with the width of the line.
  expect(() => cleanSvg(svg('<marker id="a-arrow-head-end-1" markerWidth="20"/>'))).toThrow('a marker in other units');
  expect(() => cleanSvg(svg('<marker markerUnits="userSpaceOnUse" viewBox="0 0 9 9"/>'))).toThrow('a marker in other units');
});

it('keeps a slanted grid that students read, and the axes in it', () => {
  const drawn = (width: string, line: string, more = '') =>
    cleanSvg(svg(`<g id="a-grid" stroke="#ccc" stroke-width="${width}"><line ${line}/></g><g id="a-axes" stroke="black" stroke-width="2"/>${more}`)).svg;
  const slanted = 'x1="1" y1="1" x2="5" y2="6"';
  const read = ['stroke="#838daa" stroke-width="1"', 'stroke="#414a68" stroke-width="2"'];
  for (const part of read) expect(drawn('1', slanted)).toContain(part);
  expect(drawn('1', 'x1="1" y1="1" x2="1" y2="6"')).toContain('stroke="#d5dbea" stroke-width="1"');
  // Under the curves of a phase portrait the grid is 2 wide and only a background; with a square it shows what a matrix does.
  expect(drawn('2', slanted)).toMatch(/stroke="#d5dbea" stroke-width="2".*stroke="#414a68" stroke-width="1.5"/);
  expect(drawn('2', slanted, '<path id="a-square" d="M 1 1"/>')).toMatch(/stroke="#838daa" stroke-width="2".*stroke="#414a68" stroke-width="2"/);
  expect(drawn('2', 'x1="1"', '<path id="a-grid" stroke="#808080" d="M 1 1 L 5 6"/>')).toMatch(/stroke="#d5dbea".*stroke="#414a68" stroke-width="2"/);
  // The axes of the page differ from that grid.
  expect(drawn('1', slanted, '<g stroke="gray"/>')).toContain('<g stroke="#717b99"/>');
});

describe('the labels on an area', () => {
  const css = readFileSync(join(import.meta.dirname, '../../../apps/web/features/library/library.css'), 'utf8');
  const chain = [...(/--qm-drawing-filter: (hue-rotate[^;]+)/.exec(css)?.[1] ?? '').matchAll(/([\w-]+)\(([\d.]+)/g)].map((m) => [m[1] ?? '', Number(m[2])] as const);
  type Rgb = [number, number, number];
  const turn = (rows: number[][], c: Rgb) => rows.map((row) => row.reduce((sum, k, i) => sum + k * (c[i] ?? 0), 0));
  // The matrices of the standard (Filter Effects, 8.3).
  const filters: Record<string, (c: Rgb, v: number) => number[]> = {
    'hue-rotate': (c, v) => {
      const [cos, sin] = [Math.cos((v * Math.PI) / 180), Math.sin((v * Math.PI) / 180)];
      return turn([
        [0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928],
        [0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283],
        [0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072],
      ], c);
    },
    sepia: (c, v) => turn([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]], c).map((s, i) => s * v + (c[i] ?? 0) * (1 - v)),
    contrast: (c, v) => c.map((x) => x * v + 0.5 - v / 2),
    invert: (c, v) => c.map((x) => x * (1 - 2 * v) + v),
    brightness: (c, v) => c.map((x) => x * v),
  };
  const dark = (colour: Rgb) => chain.reduce((c, [name, v]) => (filters[name]?.(c, v) ?? []).map((x) => Math.min(1, Math.max(0, x))) as Rgb, colour);
  const light = (colour: Rgb) => turn([[0.2126, 0.7152, 0.0722]], colour.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Rgb)[0] ?? 0;
  const contrast = (a: Rgb, b: Rgb) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  const ours = (author: string) => (/<path fill="#(..)(..)(..)"/.exec(cleanSvg(svg(`<path fill="${author}"/>`)).svg) ?? []).slice(1).map((x) => parseInt(x, 16) / 255) as Rgb;

  it('has the filter of the page', () => {
    expect(chain.map(([name]) => name)).toEqual(['hue-rotate', 'contrast', 'sepia', 'invert', 'brightness']);
    // Measured in a browser: the card becomes #171f30.
    expect(dark(ours('white')).map((c) => Math.round(c * 255))).toEqual([0x17, 0x1f, 0x30]);
  });

  it.each(['#ff8080', '#f77', '#8080ff', '#ccccff', 'lightblue', 'yellow', '#ccc', '#ddd', 'white'])('have 4.5:1 on %s, light and dark', (area) => {
    const [ink, colour] = [ours('black'), ours(area)];
    expect(contrast(ink, colour)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark(ink), dark(colour))).toBeGreaterThanOrEqual(4.5);
  });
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

it('keeps the style sheet of a drawing made from a PDF, in the author’s colours only', () => {
  const sheet = (css: string) => svg(`<defs><style>${css}</style></defs><path class="a" d="M0 0"/>`);
  const css = '.a{fill:none;stroke:#00f;stroke-width:6.25;transform:matrix(.1,0,0,-.1,0,274)}';
  expect(cleanSvg(sheet(css), true).svg).toContain(`<style>${css}</style>`);
  for (const bad of ['@import "x";', '.a{fill:url(#b)}', 'svg{fill:red}', '.a{fill:r\\65 d}', '.a{behavior:x}']) expect(() => cleanSvg(sheet(bad), true), bad).toThrow('SVG:');
  for (const bad of ['.a{fill:ur<text>x</text>l(//example.org/p)}', '<text>.</text>body{fill:red}']) expect(() => cleanSvg(sheet(bad), true), bad).toThrow('SVG:');
  expect(() => cleanSvg(sheet(css))).toThrow('a style sheet has no colours of ours yet');
});

it('stores a drawing with very many pieces as its points, at its own size', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="5" height="5"/></svg>');
  expect(await convertImage('a.svg', svg, true, 1000)).toMatchObject({ name: 'a.svg', width: 20, height: 10 });
  const points = await convertImage('a.svg', svg, true, 10);
  expect(points).toMatchObject({ name: 'a.webp', width: 20, height: 10 });
  expect(await sharp(points.bytes).metadata()).toMatchObject({ format: 'webp', width: 60, height: 30 });
});
