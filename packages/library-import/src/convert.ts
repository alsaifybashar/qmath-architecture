import { parse } from 'parse5';
import { attr, elementsOf, escape, escapeAttr, find, isElement, kindOf, textOf, type Element, type Node } from './dom.js';
import type { Picture } from './config.js';
import type { Image } from './image.js';
import { ID, type Section } from './schema.js';
import { checkTex, macrosOf, readable, withDefaults } from './tex.js';

/** Boxes of the author's page and the kind they get in format.md. A box that is not here stops the conversion. */
const BOXES: Record<string, string> = {
  'article.theorem.theorem-like': 'theorem',
  'article.proposition.theorem-like': 'theorem',
  'article.principle.theorem-like': 'theorem',
  'article.definition.definition-like': 'definition',
  'article.example.example-like': 'example',
  'article.question.example-like': 'example',
  'article.activity.project-like': 'activity',
  'article.exploration.project-like': 'activity',
  'article.task.exercise-like': 'activity',
  'article.exercise.exercise-like': 'exercise',
  'article.assemblage.assemblage-like': 'note',
  'article.convention.remark-like': 'note',
  'article.observation.remark-like': 'note',
  'article.note.remark-like': 'note',
  'article.objectives.goal-like': 'note',
  'article.project-like': 'activity',
  'article.exercise-like': 'exercise',
};

/** Lists in columns are `ol.lower-alpha.cols2.multicolumn`; ours are in one column. */
const COLUMNS = /\.cols\d\.multicolumn$/;

const LISTS: Record<string, string> = { 'ol.lower-alpha': 'a', 'ol.upper-alpha': 'A', 'ol.decimal': '1', 'ol.lower-roman': 'i' };

/** Elements that only group others. Their ID leads to the first thing inside. */
const WRAPPERS = new Set([
  'div.introduction',
  'div.exercisegroup-exercises',
  'div.image-box',
  'div.interactive-iframe-container',
  'div.instructions.interactive__instructions',
  'div.sbsgroup',
  'div.solutions',
  'section.introduction',
  'section.paragraphs',
]);

/** Parts of the author's page that are not the book: links to the paragraph itself, help for the figure explorer, the button of a figure we replace. */
const LEFT_OUT = new Set([
  'div.autopermalink',
  'hr.diffyqshr',
  'details.instructions.diagcess__instructions',
  'div.interactive-iframe-container__opener',
  // Room to write in on paper, and the controls of the author's page for printing it.
  'div.workspace',
  'div.print-links',
  'div.print-preview-header',
]);

const PARAGRAPHS = new Set(['div.para', 'div.para.logical', 'div.para.copyright', 'div.para.license', 'div.credit']);
const PARTS = new Set(['section.subsection', 'section.exercises', 'div.exercisegroup']);

/** What an element takes from the width of what is in it, in CSS pixels, measured on the author's page. An image in another element stops the conversion. */
const INSETS: Record<string, number> = {
  'article.activity.project-like': 12,
  'article.exploration.project-like': 12,
  'article.example.example-like': 12,
  'article.exercise.exercise-like': 0,
  'article.task.exercise-like': 0,
  'ol.lower-alpha': 44,
  'ol.decimal': 44,
  'ul.disc': 40,
  li: 0,
  'figure.figure.figure-like': 0,
  'div.sidebyside': 0,
  'section.section': 0,
  'article.note.remark-like': 12,
  'article.assemblage.assemblage-like': 12,
  'details.solution.solution-like.born-hidden-knowl': 0,
  'div.solution.solution-like.knowl__content': 0,
  'details.answer.solution-like.born-hidden-knowl': 0,
  'div.answer.solution-like.knowl__content': 0,
  'article.objectives.goal-like': 12,
  'section.worksheet': 0,
  'section.appendix': 0,
  'section.solutions': 0,
  'article.project-like': 12,
  'article.exercise-like': 0,
};

/** Elements inside a line. All others end the paragraph they stand in. */
const INLINE: Record<string, string> = {
  'em.emphasis': 'em',
  'em.alert': 'strong',
  'span.booktitle': 'em',
  'dfn.terminology': 'strong',
  'b.title': 'strong',
  'code.code-inline.tex2jax_ignore': 'code',
  br: 'br',
  'a.xref': 'a',
  'a.internal': 'a',
  'a.external': 'a',
  // In a heading of an appendix with answers, back to the exercise.
  a: 'a',
  'span.process-math': 'formula',
  'span.fillin.underline': 'blank',
  'details.ptx-footnote': 'footnote',
  'span.type': '',
  'span.latex-logo': '',
  'span.A': '',
  'span.E': '',
  'span.title': '',
  'span.codenumber': '',
  'span.space.heading-divison-mark.heading-divison-mark__space': '',
  'span.period.heading-divison-mark.heading-divison-mark__period': '',
};

/** The attributes the converter understands or knows to be only about the look of the author's page. */
const ATTRIBUTES = new Set(
  (
    'id class style title href target src alt role type scope aria-hidden aria-live aria-label ' +
    'data-src data-cml data-knowl data-reveal-label data-close-label data-contains-math-knowls data-description tabindex aria-describedby data-margins'
  ).split(' '),
);

export interface PageSource {
  /** The address on the author's site, for links to what we leave out. */
  url: string;
  bookId: string;
  /** In a trial, the pages that are in the book. A link to another one goes to the author's page. */
  pages?: Set<string>;
  /** Paths of drawings of the author that need no entry in `pictures`. */
  drawings?: RegExp;
  /** Pages of a chapter that only list its sections, and the section a link to them opens. */
  chapterPages: Map<string, string>;
  /** http addresses that were tried by hand and also answer with https. */
  https: string[];
  image: (path: string) => Image;
  /** What is known about the licence of each picture that the author did not draw with PreTeXt, by its path. */
  pictures: Record<string, Picture>;
  /** Macros of ours for the whole book. */
  macros: Record<string, string>;
  /** Width in CSS pixels of the text on the author's page. */
  column: number;
  /** The author's one-line description of a drawing. */
  describe: (path: string) => string;
}

export interface Page extends Section {
  macros: Record<string, string>;
  headings: { text: string; anchor: string }[];
  /** Author's IDs of what has no element of its own here, and the ID to use instead. */
  aliases: Map<string, string>;
  images: Set<string>;
  formulas: number;
  /** What the reader does not show as on the author's page. */
  interactive: { id: string; page: string; title: string }[];
  emptyCells: string[];
}

/** Stands for a space that is kept as it is: one in code. */
const KEPT = '\uE000';

const tidy = (html: string): string => {
  let out = html.replaceAll(/[ \t\r\n]+/g, ' ');
  // Two spaces around a tag are shown as one, and a mark counts what is shown.
  for (let before = ''; before !== out; ) [before, out] = [out, out.replaceAll(/ ((?:<[^>]+>)+) /g, ' $1')];
  return out.trim().replaceAll(KEPT, ' ');
};

/** The one element in the content of a page. */
function rootOf(document: Parameters<typeof find>[0], pageId: string): Element {
  const content = find(document, (el) => attr(el, 'id') === 'ptx-content');
  const [root, ...more] = content?.childNodes.filter((n): n is Element => isElement(n) && !LEFT_OUT.has(kindOf(n))) ?? [];
  if (!root) throw new Error(`${pageId}: not a page of a PreTeXt book`);
  if (more.length > 0) throw new Error(`${pageId}: the page holds ${more.length + 1} parts`);
  if (attr(root, 'id') !== pageId) throw new Error(`${pageId}: the page holds ${attr(root, 'id')}`);
  return root;
}

/** A chapter's own page lists its sections. We leave it out, so it may hold nothing else. */
export function checkChapterPage(html: string, pageId: string): void {
  for (const el of rootOf(parse(html), pageId).childNodes) {
    const known = isElement(el) ? ['h1.heading', 'nav.summary-links', 'div.autopermalink'].includes(kindOf(el)) : textOf(el).trim() === '';
    if (!known) throw new Error(`${pageId}: the page of the chapter holds more than the list of its sections: ${isElement(el) ? `<${kindOf(el)}>` : textOf(el).trim().slice(0, 60)}`);
  }
}

export function convertPage(html: string, pageId: string, source: PageSource): Page {
  const document = parse(html);
  const root = rootOf(document, pageId);
  const macroBlock = find(document, (el) => attr(el, 'id') === 'latex-macros');
  if (!macroBlock) throw new Error(`${pageId}: no macros`);

  const definitions = textOf(macroBlock).trim().replace(/^\\\(([^]*)\\\)$/, '$1');
  const macros = macrosOf(definitions, source.macros);
  const optional = withDefaults(definitions);
  const counters = new Map([...html.matchAll(/@counter-style ([\w-]+) \{ system: extends ([\w-]+);/g)].map((m) => [m[1], m[2]]));
  const page: Page = {
    ...titleOf(root),
    id: pageId,
    html: '',
    blocks: [],
    figures: [],
    macros,
    headings: [],
    aliases: new Map(),
    images: new Set(),
    formulas: 0,
    interactive: [],
    emptyCells: [],
  };
  const derived = new Map<string, number>();
  const paragraphs = new Set<string>();
  const stop = (el: Element, message: string): never => {
    let near: Node | null = el;
    while (near && !(isElement(near) && attr(near, 'id'))) near = near.parentNode && 'tagName' in near.parentNode ? near.parentNode : null;
    throw new Error(`${pageId}, ${near && isElement(near) ? attr(near, 'id') : 'no ID'}: ${message}`);
  };

  /** An ID for a block that has none, from the nearest ID of the author. The author never writes a dot. */
  const derive = (owner: string): string => {
    const n = (derived.get(owner) ?? 0) + 1;
    derived.set(owner, n);
    return `${owner}.${n}`;
  };

  /** The ID stands for the first element with an ID in the HTML that took the place of its element. */
  const alias = (id: string | undefined, made: string): void => {
    const first = / id="([^"]+)"/.exec(made)?.[1];
    if (id !== undefined && first !== undefined && first !== id) page.aliases.set(id, first);
  };

  /** The elements in an element that holds only elements. */
  const parts = (el: Element): Element[] =>
    el.childNodes.filter((node): node is Element => {
      if (isElement(node)) return true;
      const text = textOf(node).trim();
      return text !== '' && node.nodeName === '#text' ? stop(el, `text outside a paragraph: ${text.slice(0, 60)}`) : false;
    });

  const formula = (el: Element, display: boolean, numbered?: { number?: string }): string => {
    let text = textOf(el).trim();
    // A numbered formula of LaTeX. We show the number ourselves.
    const equation = numbered && /^\\begin\{equation\}([^]*?)(?:\\tag\{([\d.]+)\}\s*)?\\end\{equation\}$/.exec(text);
    if (equation) {
      if (equation[2]) numbered.number = equation[2];
      text = `\\begin{equation*}${equation[1]}\\end{equation*}`;
    }
    // Rows that LaTeX numbers keep their numbers in the formula; KaTeX would count a row that says nothing by itself.
    const rows = display && /^\\begin\{align\}([^]*)\\end\{align\}$/.exec(text);
    if (rows && !(rows[1] ?? '').split('\\\\').every((row) => /\\(?:tag\{[\d.]+\}|notag)/.test(row))) return stop(el, `a row that LaTeX would number: ${text.slice(0, 80)}`);
    const tex = display ? (rows ? text : /^\\begin\{(equation|align|gather)\*\}[^]*\\end\{\1\*\}$/.exec(text)?.[0]) : /^\\\(([^]*)\\\)$/.exec(text)?.[1];
    if (tex === undefined || el.childNodes.some(isElement)) return stop(el, `not a formula: ${text.slice(0, 80)}`);
    // `equation*` is what "on its own line" means; KaTeX needs the other two to line up the rows.
    const bare = tidy(tex.replace(/^\\begin\{equation\*\}([^]*)\\end\{equation\*\}$/, '$1'));
    if ((rows ? /(?<!\\)%|\\(?:label|eqref|ref)\b/ : /(?<!\\)%|\\(?:tag|label|eqref|ref)\b/).test(bare)) return stop(el, `a formula with a comment or a number: ${bare}`);
    if (optional.some((name) => new RegExp(`\\\\${name}\\s*\\[`).test(bare))) return stop(el, `a formula that gives an argument which may be left out: ${bare}`);
    try {
      checkTex(bare, display, macros);
    } catch (error) {
      return stop(el, `the formula ${bare} does not render: ${(error as Error).message}`);
    }
    page.formulas += 1;
    return escape(bare);
  };

  const link = (el: Element): string => {
    const href = attr(el, 'href') ?? '';
    const inside = /^(?:([\w-]+)\.html)?(?:#([\w.-]+))?$/.exec(href);
    if (inside && href !== '') {
      const target = source.chapterPages.get(inside[1] ?? '') ?? inside[1] ?? pageId;
      if (source.pages && !source.pages.has(target)) return `href="${escapeAttr(new URL(href, source.url).href)}" rel="noreferrer"`;
      // `finishLinks` replaces an anchor that has no element of its own.
      return `href="/library/${source.bookId}/${target}${inside[2] ? `#${inside[2]}` : ''}"`;
    }
    const secure = source.https.some((prefix) => href.startsWith(prefix)) ? href.replace(/^http:/, 'https:') : href;
    if (!secure.startsWith('https://')) return stop(el, `the address ${href} is not https`);
    return `href="${escapeAttr(new URL(secure).href)}" rel="noreferrer"`;
  };

  const checkAttributes = (el: Element) => {
    for (const { name } of el.attrs) if (!ATTRIBUTES.has(name)) stop(el, `<${kindOf(el)}> has the unknown attribute ${name}`);
    // What we replace or leave out as a whole needs no check.
    for (const child of el.childNodes) if (isElement(child) && !LEFT_OUT.has(kindOf(child)) && kindOf(child) !== 'div.exercise-wrapper') checkAttributes(child);
  };
  checkAttributes(root);

  /** The text of a line. Footnotes go to `after`, which the caller puts behind the paragraph. */
  const inline = (nodes: Node[], after?: string[]): string =>
    nodes
      .map((node): string => {
        if (node.nodeName === '#text') return escape(textOf(node));
        if (!isElement(node)) return node.nodeName === '#comment' ? '' : stop(root, `a node ${node.nodeName}`);
        if (LEFT_OUT.has(kindOf(node))) return '';
        const kind = kindOf(node);
        const tag = INLINE[kind];
        if (tag === undefined) return stop(node, `the element <${kind}> is not known inside a line`);
        if (tag === '') return inline(node.childNodes, after);
        if (tag === 'br') return '<br>';
        // A line to write on.
        if (tag === 'blank') return textOf(node).trim() === '' ? '_____' : stop(node, 'a blank with text');
        if (tag === 'formula') return `<span class="bk-fx">${formula(node, false)}</span>`;
        if (tag === 'footnote') return footnote(node, after);
        if (tag === 'code') return `<code>${inline(node.childNodes).replaceAll(/\s+/g, KEPT)}</code>`;
        const open = tag === 'a' ? `a ${link(node)}` : tag;
        return `<${open}>${inline(node.childNodes, after)}</${tag}>`;
      })
      .join('');

  const footnote = (el: Element, after?: string[]): string => {
    const id = attr(el, 'id');
    const [summary, note] = parts(el);
    if (!after || !id || !summary || !note || kindOf(summary) !== 'summary.ptx-footnote__number' || kindOf(note) !== 'div.ptx-footnote__contents') return stop(el, 'a footnote of an unknown form');
    after.push(`<details class="bk-more"><summary>${escape(attr(summary, 'title') ?? '')}</summary><p id="${id}" data-block>${tidy(inline(note.childNodes))}</p></details>`);
    return `<sup><a href="/library/${source.bookId}/${pageId}#${id}">${textOf(summary).trim()}</a></sup>`;
  };

  /**
   * A paragraph of the author can hold lists and formulas on their own line; ours cannot, so it becomes several blocks. The first
   * keeps the ID, the others get one from it.
   */
  const paragraph = (el: Element, owner: string): string => {
    let id = attr(el, 'id');
    // PreTeXt can give two paragraphs one ID: the second child of `fig-a` and the figure `fig-a-2` count their parts alike.
    if (id !== undefined && paragraphs.has(id)) id = derive(id);
    if (id !== undefined) paragraphs.add(id);
    const from = id ?? owner;
    let free = id;
    let out = '';
    let line: Node[] = [];
    const flush = () => {
      const after: string[] = [];
      const text = tidy(inline(line, after));
      line = [];
      if (text === '') return;
      out += `<p id="${free ?? derive(from)}" data-block>${text}</p>${after.join('')}`;
      free = undefined;
    };
    const walk = (nodes: Node[]) => {
      for (const node of nodes) {
        if (!isElement(node) || INLINE[kindOf(node)] !== undefined || LEFT_OUT.has(kindOf(node))) {
          line.push(node);
          continue;
        }
        flush();
        // A text of a "logical" paragraph, which can hold a quotation.
        if (kindOf(node) === 'div.para' && attr(node, 'id') === undefined) walk(node.childNodes);
        else {
          out += element(node, from);
          if (out !== '') free = undefined;
        }
      }
      flush();
    };
    walk(el.childNodes);
    alias(id, out);
    return out;
  };

  /** The parts of an element, one after the other. */
  const children = (el: Element, owner: string, skip?: Element): string =>
    parts(el)
      .map((node) => (node === skip ? '' : element(node, owner)))
      .join('');

  /** `li`, `dt`, `td`: a block when text stands directly in it, else a frame around blocks. */
  const cell = (el: Element, owner: string, tag: string): string => {
    const direct = el.childNodes.some((n) => (isElement(n) ? INLINE[kindOf(n)] !== undefined : textOf(n).trim() !== ''));
    const id = attr(el, 'id');
    if (direct) return `<${tag} id="${id ?? derive(owner)}" data-block>${tidy(inline(el.childNodes))}</${tag}>`;
    const inner = children(el, id ?? owner);
    alias(id, inner);
    return `<${tag}>${inner}</${tag}>`;
  };

  const heading = (el: Element): string => {
    const hidden = kindOf(el).includes('.hide-type');
    return tidy(inline(el.childNodes.filter((n) => !(hidden && isElement(n) && kindOf(n) === 'span.type'))));
  };

  const figure = (el: Element, owner: string): string => {
    // A figure that an appendix with answers repeats has no ID.
    const id = attr(el, 'id') ?? derive(owner);
    const caption = el.childNodes.find((n): n is Element => isElement(n) && n.tagName === 'figcaption');
    if (!caption) return stop(el, 'a figure without a caption');
    const text = tidy(inline(caption.childNodes));
    const [label = '', number = ''] = /^(?:Figure|Table) ([\dA-Z]+(?:\.\d+)*)\. /.exec(text) ?? stop(caption, `a caption of an unknown form: ${text}`);
    page.figures.push({ id, number, caption: plain(caption).slice(label.length) });
    const made = parts(el).map((n) => (n === caption ? `<figcaption id="${derive(id)}" data-block>${text}</figcaption>` : element(n, id))).join('');
    return `<figure class="bk-figure" id="${id}">${made}</figure>`;
  };

  const percent = (el: Element, name: string): number[] => {
    const value = new RegExp(`(?:^|;) *${name}: *([^;]+)`).exec(attr(el, 'style') ?? '')?.[1];
    return value === undefined ? [] : value.split(' ').map((part) => (/^[\d.]+%$/.test(part) ? Number.parseFloat(part) / 100 : stop(el, `the ${name} ${value}`)));
  };

  /** The width that the author's page gives to what is in an element. */
  const widthIn = (el: Element): number => {
    if (el === root) return source.column;
    const parent = el.parentNode as Element;
    const width = widthIn(parent);
    const kind = kindOf(el);
    if (kind === 'div.image-box') return width * (percent(el, 'width')[0] ?? 1);
    if (kind === 'div.sbsrow') return width * (1 - (percent(el, 'margin-left')[0] ?? 0) - (percent(el, 'margin-right')[0] ?? 0));
    if (/^div\.sbspanel\b/.test(kind)) return width * (percent(parent, 'grid-template-columns')[parts(parent).indexOf(el)] ?? stop(el, 'a column without a width'));
    const inset = INSETS[kind] ?? (WRAPPERS.has(kind) || PARTS.has(kind) || PARAGRAPHS.has(kind) ? 0 : stop(el, `an image in <${kind}>, whose width is not known`));
    return width - inset;
  };

  /** The place of an element on the author's page: the nearest ID around it. */
  const placeOf = (el: Element): string => {
    let near = el;
    while (attr(near, 'id') === undefined) near = near.parentNode as Element;
    return `${source.url}${pageId}.html#${attr(near, 'id')}`;
  };

  /** An image of LaTeX has its own size on the author's page: `width:215pt`, or a share of the text up to `max-width:4.5in`. */
  const shownWidth = (el: Element, room: number): number => {
    const style = attr(el, 'style') ?? '';
    const length = (name: string): number | undefined => {
      const [, value, unit] = new RegExp(`(?:^|;) *${name}: *([\\d.]+)(pt|in)`).exec(style) ?? [];
      return value === undefined ? undefined : Number(value) * (unit === 'in' ? 96 : 4 / 3);
    };
    return Math.min(room, length('width') ?? room, length('max-width') ?? room);
  };

  const image = (path: string, alt: string, el: Element, owner: string): string => {
    const picture = source.pictures[path];
    // The author draws the SVG files in `generated/`; all others can be the work of somebody else.
    if (!picture && !(source.drawings ?? /^generated\/.*\.svg$/).test(path)) return stop(el, `nothing is known about the licence of the picture ${path}`);
    if (picture?.removed) return `<p id="${derive(owner)}" data-block><a href="${escapeAttr(placeOf(el))}" rel="noreferrer">Picture on the author’s page</a></p>`;
    const { name, width: ownWidth, height: ownHeight } = source.image(path);
    const width = shownWidth(el, widthIn(el.parentNode as Element));
    if (alt.trim() === '') stop(el, `the image ${path} has no description`);
    page.images.add(path);
    return `<img src="images/${name}" alt="${escapeAttr(tidy(alt))}" width="${Math.round(width)}" height="${Math.round((width * ownHeight) / ownWidth)}">${picture?.credit ? credit(picture.credit, owner) : ''}`;
  };

  const credit = ({ title, url, creator, licence, note }: NonNullable<Picture['credit']>, owner: string): string => {
    const to = (address: string, words: string) => `<a href="${escapeAttr(address)}" rel="noreferrer">${escape(words)}</a>`;
    return `<p id="${derive(owner)}" data-block>Picture: ${to(url, title)} by ${escape(creator)}, ${to(licence.url, licence.name)}, ${escape(note)}</p>`;
  };

  const interactive = (el: Element, owner: string): string => {
    const id = attr(el, 'id');
    const title = attr(el, 'title');
    if (!id || !title || attr(el, 'src') !== `${id}-if.html`) return stop(el, 'an unknown frame');
    page.interactive.push({ id, page: `${source.url}${id}.html`, title });
    return `<p id="${derive(owner)}" data-block><a href="${escapeAttr(`${source.url}${id}.html`)}" rel="noreferrer">Interactive figure on the author’s page</a></p>`;
  };

  const element = (el: Element, owner: string): string => {
    const kind = kindOf(el);
    if (LEFT_OUT.has(kind)) return '';
    const id = attr(el, 'id');
    const inner = id ?? owner;
    if (PARAGRAPHS.has(kind)) return paragraph(el, owner);
    // A problem of WeBWorK is not in the author's source: his server makes it, mostly from the Open Problem Library, which is CC BY-NC-SA 3.0.
    if (kind === 'div.exercise-wrapper') return `<p id="${derive(owner)}" data-block><a href="${escapeAttr(placeOf(el.parentNode as Element))}" rel="noreferrer">Online exercise on the author’s page</a></p>`;
    // A part of a section that only prints alone. Its heading is a blank.
    if (kind === 'section.worksheet') {
      const title = parts(el).find((n) => n.tagName.startsWith('h'));
      const name = title && find(title, (n) => kindOf(n) === 'span.title');
      if (!title || !name || plain(name) !== '') return stop(el, 'a worksheet with a title');
      const made = children(el, inner, title);
      alias(id, made);
      return made;
    }
    if (WRAPPERS.has(kind)) {
      const made = children(el, inner);
      alias(id, made);
      return made;
    }
    if (kind in BOXES || PARTS.has(kind)) {
      const title = el.childNodes.find(isElement);
      // An answer in an appendix repeats its exercise without an ID.
      if ((!id && !(kind in BOXES)) || !title || !/^h[2-6]\.heading/.test(kindOf(title))) return stop(el, `<${kind}> without an ID or a title`);
      const text = heading(title);
      if (text === '') return stop(el, `<${kind}> without a title`);
      if (kind in BOXES) {
        // The names of some problems are longer than an ID of ours may be.
        const box = id !== undefined && ID.test(id) ? id : derive(owner);
        const made = `<div class="bk-box" data-kind="${BOXES[kind]}" id="${box}"><p class="bk-box-title">${text}</p>${children(el, box, title)}</div>`;
        alias(id, made);
        return made;
      }
      if (!id) return stop(el, `<${kind}> without an ID`);
      const name = title.childNodes.find((n) => isElement(n) && kindOf(n) === 'span.title');
      page.headings.push({ text: plain(name ?? title), anchor: id });
      const level = title.tagName === 'h2' ? 'h2' : 'h3';
      return `<section class="bk-section" id="${id}"><${level}>${text}</${level}>${children(el, id, title)}</section>`;
    }
    const list = kind.replace(COLUMNS, '');
    if (list in LISTS) {
      const style = attr(el, 'style');
      const marks = /^list-style: ([\w-]+);$/.exec(style ?? '')?.[1];
      if (style !== undefined && counters.get(marks) !== list.slice(3)) return stop(el, `a list <${kind}> with the marks ${style}`);
      const made = children(el, inner);
      alias(id, made);
      return `<ol type="${LISTS[list]}">${made}</ol>`;
    }
    switch (kind) {
      // Says which chapter and section the answers after it belong to.
      case 'h2.heading.hide-type':
      case 'h3.heading.hide-type': {
        const text = heading(el);
        return text === '' ? '' : `<${el.tagName}>${text}</${el.tagName}>`;
      }
      case 'ul.disc':
      case 'ul.circle':
      case 'dl.description-list':
      case 'dl.description-list.narrow':
      case 'blockquote.blockquote': {
        const made = children(el, inner);
        alias(id, made);
        return `<${el.tagName}>${made}</${el.tagName}>`;
      }
      case 'cite.attribution': {
        // The signature under a preface. An e-mail address is personal data and is left out.
        const lines = el.childNodes.filter((n) => !(isElement(n) && n.tagName === 'a' && attr(n, 'href')?.startsWith('mailto:')));
        while (lines.length > 0 && isElement(lines.at(-1) as Node) && (lines.at(-1) as Element).tagName === 'br') lines.pop();
        return `<p id="${derive(owner)}" data-block><cite>${tidy(inline(lines))}</cite></p>`;
      }
      case 'li':
      case 'dt':
      case 'dd':
        return cell(el, owner, el.tagName);
      case 'div.displaymath.process-math': {
        const numbered: { number?: string } = {};
        const made = formula(el, true, numbered);
        return `<div class="bk-fx bk-display" id="${id ?? derive(owner)}" data-block${numbered.number ? ` data-number="${numbered.number}"` : ''}>${made}</div>`;
      }
      case 'pre.code-display.tex2jax_ignore.clipboardable':
        return `<pre class="bk-code" id="${id ?? derive(owner)}" data-block>${escape(code(textOf(el)))}</pre>`;
      case 'div.ptx-sagecell.sagecell-sage': {
        const [script, ...more] = parts(el);
        if (!id || !script || more.length > 0 || attr(script, 'type') !== 'text/x-sage') return stop(el, 'an unknown Sage cell');
        const text = code(textOf(script));
        if (text !== '') return `<pre class="bk-code" id="${id}" data-block>${escape(text)}</pre>`;
        page.emptyCells.push(id);
        return `<p class="bk-cell"><a href="${escapeAttr(placeOf(el))}" rel="noreferrer">Calculate this on the author’s page (Sage)</a></p>`;
      }
      case 'figure.figure.figure-like':
      case 'figure.table.table-like':
        return figure(el, owner);
      case 'div.ChemAccess-element':
        return image(attr(el, 'data-src') ?? '', source.describe(attr(el, 'data-cml') ?? ''), el, owner);
      case 'img.contained':
      case 'img.diffyimg':
      case 'img.diffyimg.diffyfloatright':
        return image(attr(el, 'src') ?? '', attr(el, 'alt') ?? '', el, owner);
      case 'iframe':
        return interactive(el, owner);
      case 'details.answer.solution-like.born-hidden-knowl':
      case 'details.image-description':
      case 'details.hint.solution-like.born-hidden-knowl':
      case 'details.solution.solution-like.born-hidden-knowl':
      case 'details.solution-like.born-hidden-knowl': {
        const [summary, body, ...more] = parts(el);
        const named = /^details\.(answer|hint|solution)\./.exec(kind)?.[1];
        const label = kind === 'details.image-description' ? 'Description of the figure' : named ? `${named[0]?.toUpperCase()}${named.slice(1)}` : 'Instructions';
        const known = kind === 'details.image-description' ? 'summary' : 'summary.knowl__link';
        if (!summary || !body || more.length > 0 || kindOf(summary) !== known || !/^(?:div|div(?:\.(?:answer|hint|solution))?\.solution-like\.knowl__content)$/.test(kindOf(body))) return stop(el, 'a folded part of an unknown form');
        // Only instructions of a figure are folded in this book. A hint or an answer would need its own label.
        if (known !== 'summary' && textOf(summary).trim() !== `${label}.`) return stop(el, `a folded part "${textOf(summary).trim()}"`);
        // The author can leave a full stop between two paragraphs; then it is a line of its own.
        const loose = body.childNodes.some((n) => !isElement(n) && n.nodeName === '#text' && textOf(n).trim() !== '');
        const made = loose ? paragraph(body, inner) : children(body, attr(body, 'id') ?? inner);
        return `<details class="bk-more"><summary>${label}</summary>${made}</details>`;
      }
      case 'div.sidebyside': {
        const row = parts(el).filter((n) => !LEFT_OUT.has(kindOf(n)));
        const [first] = row;
        if (!first || row.length > 1 || kindOf(first) !== 'div.sbsrow') return stop(el, 'an unknown row');
        const panels = parts(first).map((panel) => (/^div\.sbspanel\b/.test(kindOf(panel)) ? children(panel, inner) : stop(panel, 'an unknown panel')));
        const filled = panels.filter((made) => made !== '');
        return filled.length === 1 ? filled.join('') : `<div class="bk-row">${panels.map((made) => `<div>${made}</div>`).join('')}</div>`;
      }
      case 'table.tabular':
      case 'div.tabular-box.natural-width': {
        const table = kind === 'table.tabular' ? el : el.childNodes.find(isElement);
        const body = table?.childNodes.find(isElement);
        if (!table || kindOf(table) !== 'table.tabular' || body?.tagName !== 'tbody') return stop(el, 'an unknown table');
        const rows = parts(body).map((row) => ({
          head: kindOf(row) === 'tr.header-horizontal',
          html: `<tr>${parts(row).map((c) => cell(c, owner, c.tagName)).join('')}</tr>`,
        }));
        const part = (tag: string, some: typeof rows) => (some.length > 0 ? `<${tag}>${some.map((r) => r.html).join('')}</${tag}>` : '');
        return `<div class="bk-scroll"><table>${part('thead', rows.filter((r) => r.head))}${part('tbody', rows.filter((r) => !r.head))}</table></div>`;
      }
      default:
        return stop(el, `the element <${kind}> is not known`);
    }
  };

  const title = root.childNodes.find((n): n is Element => isElement(n) && n.tagName === 'h1');
  page.html = children(root, pageId, title);
  return page;
}

/** Blank lines around code and spaces at the end of a line are not shown. */
const code = (text: string): string => text.replace(/^(?:[ \t]*\n)+/, '').replaceAll(/[ \t]+$/gm, '').trimEnd();

/** A title as text, with formulas as readable text. */
export function plain(...nodes: Node[]): string {
  const read = (n: Node): string => {
    if (isElement(n) && kindOf(n) === 'span.process-math') return readable(textOf(n).trim().replace(/^\\\(([^]*)\\\)$/, '$1'));
    if (isElement(n)) return LEFT_OUT.has(kindOf(n)) ? '' : n.childNodes.map(read).join('');
    return textOf(n);
  };
  return nodes.map(read).join('').replaceAll(/\s+/g, ' ').trim();
}

function titleOf(root: Element): { number: string; title: string } {
  const h1 = root.childNodes.find((n): n is Element => isElement(n) && n.tagName === 'h1');
  if (!h1) throw new Error(`${attr(root, 'id')}: no title`);
  const part = (name: string) => find(h1, (el) => kindOf(el) === `span.${name}`);
  const number = part('codenumber');
  return { number: number ? textOf(number).trim() : '', title: plain(part('title') ?? h1) };
}

export interface TocChapter {
  id: string;
  number: string;
  title: string;
  sections: { id: string; number: string; title: string }[];
}

/** The chapters and the pages in them, from the contents beside each page. With `only`, just these chapters. */
export function readContents(html: string, only?: string[]): TocChapter[] {
  const toc = find(parse(html), (el) => attr(el, 'id') === 'ptx-toc');
  const list = toc?.childNodes.find(isElement);
  if (!list) throw new Error('No contents on the page');
  const items = (ul: Element) =>
    ul.childNodes.filter(isElement).map((li) => {
      const [box, inside] = li.childNodes.filter(isElement);
      const a = box && find(box, (el) => kindOf(el) === 'a.internal');
      const id = /^([\w-]+)\.html$/.exec((a && attr(a, 'href')) ?? '')?.[1];
      const name = a && find(a, (el) => kindOf(el) === 'span.title');
      if (!a || !id || !name) throw new Error(`An unknown entry in the contents: ${textOf(li).trim().slice(0, 60)}`);
      const number = find(a, (el) => kindOf(el) === 'span.codenumber');
      return { id, kind: kindOf(li).replace(/\.(?:contains-)?active\b/g, ''), number: number ? textOf(number).trim().replace(/\.$/, '') : '', title: plain(name), inside };
    });
  const found = items(list).filter(({ id }) => !only || only.includes(id));
  if (only && found.length !== only.length) throw new Error(`The contents do not have the chapters ${only.join(', ')}`);
  return found.flatMap(({ id, kind, number, title, inside }) => {
    const sections = inside ? items(inside).map((s) => ({ ...s })) : [];
    // The back matter is not a chapter, but each appendix in it is one, with one section.
    if (kind === 'li.toc-item.toc-backmatter') {
      const other = sections.find((s) => !/^li\.toc-item\.toc-(?:appendix|solutions|index|colophon)$/.test(s.kind));
      if (other) throw new Error(`An unknown part at the end of the book: ${other.kind}`);
      return sections.filter((s) => /^li\.toc-item\.toc-(?:appendix|solutions)$/.test(s.kind)).map((s) => ({ id: s.id, number: s.number, title: s.title, sections: [{ id: s.id, number: s.number, title: s.title }] }));
    }
    if (kind !== 'li.toc-item.toc-chapter' && kind !== 'li.toc-item.toc-frontmatter') throw new Error(`An unknown part of the book: ${kind}`);
    return [{ id, number, title, sections: sections.map((s) => ({ id: s.id, number: s.number, title: s.title })) }];
  });
}

/** The author's index: each term and the places it leads to. */
export function readIndex(html: string): { text: string; sectionId: string; anchor: string }[] {
  const content = find(parse(html), (el) => attr(el, 'id') === 'ptx-content');
  if (!content) throw new Error('No index on the page');
  // A term with terms under it stands before them and may lead nowhere itself.
  const items = [...elementsOf(content)].filter((el) => /^div\.(?:sub)*indexitem$/.test(kindOf(el)));
  const above: string[] = [];
  return items
    .flatMap((el, i) => {
      const places = el.childNodes.filter((n): n is Element => isElement(n) && kindOf(n) === 'span.indexknowl');
      const depth = kindOf(el).split('sub').length - 1;
      above[depth] = plain(...el.childNodes.filter((n) => !(isElement(n) && kindOf(n) === 'span.indexknowl')));
      const term = above.slice(0, depth + 1).join(', ');
      const links = places.flatMap((p) => p.childNodes.filter(isElement));
      const next = items[i + 1];
      if (links.length === 0 && !(next && kindOf(next).split('sub').length - 1 > depth)) throw new Error(`The index term ${term} leads nowhere`);
      return links.map((a) => {
        const [, sectionId, anchor] = /^([\w-]+)\.html#([\w-]+)$/.exec(attr(a, 'href') ?? '') ?? [];
        if (!sectionId || !anchor) throw new Error(`The index term ${term} leads to ${attr(a, 'href')}`);
        return { text: term, sectionId, anchor };
      });
    });
}
