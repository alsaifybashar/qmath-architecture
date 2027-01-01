import { parseFragment } from 'parse5';
import { attr, elementsOf, isElement, kindOf, textOf, type Element } from './dom.js';
import { ID } from './schema.js';

const BOX_KINDS = new Set(['theorem', 'definition', 'example', 'activity', 'exercise', 'proof', 'note']);

/** The attributes of each kind of element of format.md, `!` when it must be there. An element that is not here is an error. */
const ALLOWED: Record<string, string[]> = {
  p: ['id', 'data-block'],
  'p.bk-box-title': [],
  'p.bk-cell': [],
  div: ['id', 'data-block'],
  'div.bk-fx.bk-display': ['id!', 'data-block!', 'data-number'],
  'div.bk-box': ['id!', 'data-kind!'],
  'div.bk-row': [],
  'div.bk-scroll': [],
  'section.bk-section': ['id!'],
  h2: [],
  h3: [],
  h4: [],
  ul: [],
  ol: ['type!', 'start'],
  li: ['id', 'data-block'],
  dl: [],
  dt: ['id', 'data-block'],
  dd: ['id', 'data-block'],
  em: [],
  strong: [],
  code: [],
  br: [],
  sub: [],
  sup: [],
  cite: [],
  'pre.bk-code': ['id!', 'data-block!'],
  'span.bk-fx': [],
  a: ['href!', 'rel'],
  img: ['src!', 'alt!', 'width!', 'height!'],
  'figure.bk-figure': ['id!'],
  figcaption: ['id!', 'data-block!'],
  'details.bk-more': [],
  summary: [],
  blockquote: [],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  th: ['id', 'data-block'],
  td: ['id', 'data-block'],
  caption: [],
};

const INLINE = new Set(['em', 'strong', 'code', 'br', 'sub', 'sup', 'cite', 'span', 'a']);
/** Elements whose text a mark cannot reach: they are not blocks. */
const LABELS = new Set(['h2', 'h3', 'h4', 'summary']);

export interface Checked {
  blocks: string[];
  ids: string[];
  /** Links inside the library, as written. */
  links: string[];
  images: { src: string; width: string; height: string }[];
  formulas: { tex: string; display: boolean }[];
}

/** Reads the HTML of a section with its own rules, so that a mistake of the converter is not repeated here. Throws at the first breach. */
export function checkHtml(html: string): Checked {
  const found: Checked = { blocks: [], ids: [], links: [], images: [], formulas: [] };
  const seen = new Set<string>();
  // Browsers repair broken nesting by moving elements, which would move the marks.
  const fragment = parseFragment(html, {
    onParseError: (e) => {
      throw new Error(`HTML: ${e.code} at character ${e.startOffset}: ${html.slice(Math.max(0, e.startOffset - 60), e.startOffset + 60)}`);
    },
  });

  const visit = (el: Element, block: string | undefined, label: boolean) => {
    const kind = kindOf(el);
    const allowed = ALLOWED[kind];
    if (!allowed) throw new Error(`HTML: <${kind}> is not allowed`);
    for (const { name, value } of el.attrs) {
      if (name !== 'class' && !allowed.includes(name) && !allowed.includes(`${name}!`)) throw new Error(`HTML: <${kind}> has the attribute ${name}`);
      if (/^\s|\s$/.test(value)) throw new Error(`HTML: space around the ${name} of <${kind}>`);
    }
    for (const name of allowed) if (name.endsWith('!') && attr(el, name.slice(0, -1)) === undefined) throw new Error(`HTML: <${kind}> without ${name.slice(0, -1)}`);

    const id = attr(el, 'id');
    if (id !== undefined) {
      if (!ID.test(id)) throw new Error(`HTML: the ID ${id} has a wrong form`);
      if (seen.has(id)) throw new Error(`HTML: the ID ${id} is there twice`);
      seen.add(id);
      found.ids.push(id);
    }
    const isBlock = attr(el, 'data-block') !== undefined;
    if (isBlock) {
      if (id === undefined) throw new Error(`HTML: a block <${kind}> without an ID`);
      if (block !== undefined) throw new Error(`HTML: the block ${id} is inside the block ${block}`);
      if (textOf(el).trim() === '') throw new Error(`HTML: the block ${id} is empty`);
      found.blocks.push(id);
    }
    const here = isBlock ? id : block;
    if (here !== undefined && !isBlock && !INLINE.has(el.tagName)) throw new Error(`HTML: <${kind}> inside the block ${here}`);

    const boxKind = attr(el, 'data-kind');
    if (boxKind !== undefined) {
      if (!BOX_KINDS.has(boxKind)) throw new Error(`HTML: a box of the kind ${boxKind}`);
      const [title] = el.childNodes;
      if (!title || !isElement(title) || kindOf(title) !== 'p.bk-box-title') throw new Error(`HTML: the box ${id} does not start with its title`);
    }
    if (kind === 'section.bk-section' && !/^h[23]$/.test(el.childNodes[0]?.nodeName ?? '')) throw new Error(`HTML: the part ${id} does not start with a heading`);
    if (kind === 'ol' && !/^[1aAiI]$/.test(attr(el, 'type') ?? '')) throw new Error('HTML: a list of an unknown type');
    if (el.tagName === 'table' && (!el.parentNode || !('tagName' in el.parentNode) || kindOf(el.parentNode) !== 'div.bk-scroll')) throw new Error('HTML: a table that cannot scroll');

    const [link, ...more] = el.childNodes;
    if (kind === 'p.bk-cell' && (more.length > 0 || !link || !isElement(link) || !/^https:/.test(attr(link, 'href') ?? ''))) throw new Error('HTML: an empty cell that is not one link to the author’s page');
    const number = attr(el, 'data-number');
    if (number !== undefined && !/^[\dA-Z]+(?:\.\d+)*$/.test(number)) throw new Error(`HTML: the number ${number} has a wrong form`);

    const href = attr(el, 'href');
    if (href?.startsWith('/library/')) found.links.push(href);
    else if (href !== undefined && (!/^https:\/\/[^\s"<>]+$/.test(href) || attr(el, 'rel') !== 'noreferrer')) throw new Error(`HTML: the link ${href} is not allowed`);

    if (el.tagName === 'img') {
      const [src = '', width = '', height = ''] = ['src', 'width', 'height'].map((name) => attr(el, name));
      if (!/^images\/[\w.-]+\.(?:svg|jpg|webp)$/.test(src)) throw new Error(`HTML: the image address ${src} is not allowed`);
      if (!/^[1-9]\d*$/.test(width) || !/^[1-9]\d*$/.test(height)) throw new Error(`HTML: the image ${src} has no size`);
      if (!attr(el, 'alt')) throw new Error(`HTML: the image ${src} has no description`);
      found.images.push({ src, width, height });
    }
    if (kind === 'span.bk-fx' || kind === 'div.bk-fx.bk-display') {
      if (el.childNodes.some(isElement)) throw new Error('HTML: an element inside a formula');
      found.formulas.push({ tex: textOf(el), display: el.tagName === 'div' });
    }
    const named = label || LABELS.has(el.tagName) || kind === 'p.bk-box-title' || kind === 'p.bk-cell';
    for (const child of el.childNodes) {
      if (isElement(child)) visit(child, here, named);
      else if (child.nodeName !== '#text') throw new Error(`HTML: ${child.nodeName} is not allowed`);
      else if (here === undefined && !named) throw new Error(`HTML: text outside a block in <${kind}>: ${textOf(child).slice(0, 60)}`);
    }
  };
  for (const child of fragment.childNodes) {
    if (!isElement(child)) throw new Error(`HTML: ${child.nodeName} at the top: ${textOf(child).slice(0, 60)}`);
    visit(child, undefined, false);
  }
  if ([...elementsOf(fragment)].length === 0) throw new Error('HTML: no content');
  return found;
}
