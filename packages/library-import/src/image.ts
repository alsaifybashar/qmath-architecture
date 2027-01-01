import { DOMParser, XMLSerializer, type Element, type Node } from '@xmldom/xmldom';
import sharp from 'sharp';
import { restyle } from './look.js';

export interface Image {
  /** The file name, whose extension can differ from the author's. */
  name: string;
  bytes: Buffer;
  width: number;
  height: number;
}

const SVG_ELEMENTS = new Set(['svg', 'g', 'defs', 'line', 'path', 'circle', 'use', 'rect', 'marker', 'clipPath', 'text', 'style', 'symbol']);
const SVG_ATTRIBUTES = new Set(
  (
    'xmlns version viewBox width height x y x1 y1 x2 y2 cx cy r d id transform stroke stroke-width stroke-dasharray stroke-miterlimit fill opacity role style ' +
    'markerWidth markerHeight markerUnits orient refX refY clip-path marker-start marker-mid marker-end font-family font-size font-weight ' +
    'class stroke-linecap stroke-linejoin ' +
    // Drawings that pdftocairo and GeoGebra made.
    'overflow clip-rule fill-opacity stroke-opacity paint-order font-style text-decoration text-anchor dominant-baseline'
  ).split(' '),
);
/** Speech and structure for the author's figure explorer, and prefixes; they draw nothing. */
const SVG_DROPPED = /^(?:data-[\w-]+|focusable|xmlns:\w+)$/;
const XLINK = 'http://www.w3.org/1999/xlink';
const DECLARATION = '(?:vertical-align|aspect-ratio|background|clip-rule|transform|stroke(?:-(?:width|linecap|linejoin|miterlimit|dasharray|opacity))?|fill(?:-rule|-opacity)?)\\s*:[\\w#.,%() /-]+';
const SVG_STYLE = new RegExp(`^\\s*(?:${DECLARATION}(?:;\\s*|$))*$`);
/** The `<style>` of a drawing made from a PDF: rules for classes, with what a `style` attribute may say. */
const SVG_SHEET = new RegExp(`^(?:\\.[\\w-]+\\{(?:${DECLARATION}(?:;|(?=\\})))+\\})*$`);

/** The drawing in the look of Formla, or as it is, or an error for anything that is not on the lists above. */
export function cleanSvg(source: string, asItIs = false): { svg: string; width: number; height: number } {
  const fail = (_level: string, message: string) => {
    throw new Error(`SVG: ${message}`);
  };
  if (/<!(?:DOCTYPE|ENTITY)/i.test(source)) throw new Error('SVG: a document type is not allowed');
  const root = new DOMParser({ onError: fail }).parseFromString(source, 'image/svg+xml').documentElement;
  if (root?.tagName !== 'svg') throw new Error('SVG: the file is not an SVG image');

  const visit = (el: Element) => {
    if (!SVG_ELEMENTS.has(el.tagName)) throw new Error(`SVG: <${el.tagName}> is not allowed`);
    for (const { name, localName, namespaceURI, value } of [...el.attributes]) {
      if (SVG_DROPPED.test(name)) el.removeAttribute(name);
      // CSS reads `\75 rl(` as `url(`.
      else if (value.includes('\\')) throw new Error(`SVG: a backslash in ${name}`);
      else if (name === 'href' || (namespaceURI === XLINK && localName === 'href')) {
        if (!/^#[\w.-]+$/.test(value)) throw new Error(`SVG: the address ${value} is not allowed`);
        // Browsers read `href` without the old prefix, which has three names in these files.
        el.removeAttribute(name);
        el.setAttribute('href', value);
      } else if (!SVG_ATTRIBUTES.has(name)) throw new Error(`SVG: the attribute ${name} is not allowed`);
      else if (/url\(/i.test(value) && !/^url\(#[\w.-]+\)$/.test(value)) throw new Error(`SVG: the address ${value} is not allowed`);
      else if (name === 'style' && !SVG_STYLE.test(value)) throw new Error(`SVG: the style ${value} is not allowed`);
    }
    // A browser reads only the text right inside <style>, `textContent` also that of its elements.
    if (el.tagName === 'style' && (Array.from(el.childNodes).some((n) => n.nodeType === 1) || !SVG_SHEET.test(el.textContent ?? '') || /url\(/i.test(el.textContent ?? ''))) throw new Error('SVG: a style sheet that is not known');
    for (const child of [...el.childNodes] as Node[]) {
      if (child.nodeType === 1) visit(child as Element);
      else if (child.nodeType === 8) el.removeChild(child);
      else if (child.nodeType !== 3) throw new Error(`SVG: a node of type ${child.nodeType} is not allowed`);
      else if (el.tagName !== 'text' && el.tagName !== 'style') {
        if (child.nodeValue?.trim()) throw new Error(`SVG: text in <${el.tagName}>`);
        el.removeChild(child);
      }
    }
  };
  visit(root);
  if (!asItIs) restyle(root);

  // GeoGebra names no view box, and without one a smaller picture is cut off and not scaled.
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${root.getAttribute('width')} ${root.getAttribute('height')}`);
  const [, , width, height] = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  if (!width || !height) throw new Error('SVG: no size');
  return { svg: `${new XMLSerializer().serializeToString(root)}\n`, width: Math.round(width), height: Math.round(height) };
}

/** An SVG image in our look and without what does not draw, a JPEG as it is, and a PNG as lossless WebP: the same points in half the bytes. */
export async function convertImage(name: string, bytes: Buffer, asItIs = false, rasterAbove = Infinity): Promise<Image> {
  if (name.endsWith('.svg')) {
    const { svg, width, height } = cleanSvg(bytes.toString('utf8'), asItIs);
    const drawn = Buffer.from(svg);
    if (drawn.length <= rasterAbove) return { name, bytes: drawn, width, height };
    // Three points for each of the drawing's, so that it stays sharp on a phone and when made larger.
    const points = await sharp(drawn, { density: 216 }).webp({ lossless: true, exact: true, effort: 6 }).toBuffer();
    return { name: name.replace(/\.svg$/, '.webp'), bytes: points, width, height };
  }
  const { format, width, height } = await sharp(bytes).metadata();
  if (format === 'jpeg' && name.endsWith('.jpg')) return { name, bytes, width, height };
  if (format !== 'png' || !name.endsWith('.png')) throw new Error(`${name}: images of type ${format} are not known`);
  return { name: name.replace(/\.png$/, '.webp'), bytes: await sharp(bytes).webp({ lossless: true, exact: true, effort: 6 }).toBuffer(), width, height };
}
