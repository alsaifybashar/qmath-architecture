/**
 * Compares the files of a book with the author's XML source. On purpose it uses nothing from the converter: it reads the source
 * with other rules, and turns both sides into one list of words, formulas, images, lists and boxes that must be equal.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { DOMParser, type Element as XmlElement } from '@xmldom/xmldom';
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import sharp from 'sharp';
import type { Config } from './config.js';
import { REASONS } from './reasons.js';

const XML_ID = 'http://www.w3.org/XML/1998/namespace';
const PREFIGURE = 'https://prefigure.org';

/** Source that the author's page does not show, and what it uses in another place. */
const HIDDEN = new Set(['idx', 'hint', 'answer', 'solution', 'shortdescription', 'colophon-items', 'col']);
/** The label of a box on the page. */
const LABELS: Record<string, string> = {
  activity: 'Activity',
  exploration: 'Preview Activity',
  assemblage: '',
  convention: 'Notation',
  definition: 'Definition',
  example: 'Example',
  note: 'Note',
  observation: 'Observation',
  principle: 'Principle',
  proposition: 'Proposition',
  question: 'Question',
  theorem: 'Theorem',
};
const GROUPS = new Set(
  'activity assemblage convention definition example observation principle proposition question theorem exploration task exercise introduction statement p sidebyside sbsgroup stack worksheet subsection exercises exercisegroup section appendix paragraphs table instructions description blockquote dedication acknowledgement preface chapter colophon attribution line'.split(
    ' ',
  ),
);

const spaced = (token: string) => ` ${token} `;
/** PreTeXt sets a formula that is alone in a list item in display style. */
const formula = (tex: string) => `⟦${tex.replaceAll('\\amp', '&').replaceAll('\\lt', '<').replaceAll('\\gt', '>').replaceAll(/\s+/g, '').replace(/^(?:\\displaystyle)+/, '').replace(/\\\\(?=\\end\{(?:align|gather)\*\}|$)/, '')}⟧`;

/** The converter may only change http to https; a browser adds the slash. */
const address = (href: string) => href.replace(/^http:/, 'https:').replace(/^(https:\/\/[^/]+)\/$/, '$1');

/** One form for both sides: quotes, spaces, and the full stop that PreTeXt moves into the formula before it. */
function tokens(text: string): string[] {
  return text
    .replaceAll(/[“”]/g, '"')
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/((?:\\text\{[.,;:?!]+\})+)((?:\\tag\{[\d.]+\}|\\notag|\\end\{(?:cases|align|gather)\*?\})*)⟧/g, (_, ends: string, close: string) => `${close}⟧${ends.replaceAll(/\\text|[{}]/g, '')}`)
    .replaceAll(/(?<=⟧[.,;:?!]*) (?=[.,;:?!]+(?: |$))/g, '')
    .split(/[ \u00a0]+/)
    .filter(Boolean);
}

/** Code with its lines, without the indentation of the file around it. */
function codeToken(text: string): string {
  const lines = text.replaceAll('\t', '        ').split('\n').map((l) => l.trimEnd());
  const depth = Math.min(...lines.filter(Boolean).map((l) => l.length - l.trimStart().length));
  const code = lines.map((l) => l.slice(depth)).join('\n').replace(/^\n+/, '').trimEnd();
  return code === '' ? '' : spaced(`CODE:${code.replaceAll('\n', '⏎').replaceAll(' ', '·')}`);
}

/** Macros that PreTeXt adds to those of the author. */
const PRETEXT_MACROS: [string, string][] = [['\\lt', '<'], ['\\gt', '>'], ['\\amp', '&']];

class Source {
  readonly root: XmlElement;
  private readonly byId = new Map<string, XmlElement>();
  private readonly sections = new Map<XmlElement, string>();
  private readonly targets = new Set<XmlElement>();
  /** The numbers that PreTeXt gives to sections, parts, boxes, figures and exercises. */
  private readonly numbers = new Map<XmlElement, string>();

  constructor(
    folder: string,
    private readonly config: Config,
  ) {
    this.root = this.read(join(folder, config.xml.root));
    const visit = (el: XmlElement) => {
      const component = el.getAttribute('component');
      if (component && !config.xml.components.includes(component)) {
        el.parentNode?.removeChild(el);
        return;
      }
      for (const id of [el.getAttribute('label'), el.getAttributeNS(XML_ID, 'id')]) if (id) this.byId.set(id, el);
      this.children(el).forEach(visit);
    };
    visit(this.root);
    for (const x of this.root.getElementsByTagName('xref')) {
      const target = this.find(x.getAttribute('ref') ?? '');
      if (target) this.targets.add(target);
    }
    [...this.root.getElementsByTagName('chapter')].forEach((chapter, i) => {
      this.children(chapter)
        .filter((c) => c.localName === 'section')
        .forEach((section, j) => this.count(section, `${i + 1}.${j + 1}`));
    });
    // An appendix with answers has a letter like the others.
    const [back] = this.root.getElementsByTagName('backmatter');
    const appendices = back ? this.children(back).filter((c) => c.localName === 'appendix' || c.localName === 'solutions') : [...this.root.getElementsByTagName('appendix')];
    appendices.forEach((appendix, i) => this.count(appendix, String.fromCharCode(65 + i)));
  }

  /** One row of numbers for all boxes, figures and tables of a section, and one for its parts; exercises start again in each part. */
  private count(section: XmlElement, number: string): void {
    this.numbers.set(section, number);
    let [parts, things, exercises, projects] = [0, 0, 0, 0];
    let equations = 0;
    const visit = (el: XmlElement) => {
      // How a drawing is made has its own `definition`s, which are not numbered.
      for (const child of this.children(el).filter((c) => c.namespaceURI !== PREFIGURE)) {
        const name = child.localName ?? '';
        if (name === 'md' && child.getAttribute('number') === 'yes') {
          const rows = this.children(child).filter((c) => c.localName === 'mrow');
          for (const row of rows.length > 0 ? rows.filter((r) => r.getAttribute('number') !== 'no') : [child]) row.setAttribute('eqnumber', `${number}.${(equations += 1)}`);
        }
        if (name === 'subsection' || name === 'exercises') {
          exercises = 0;
          this.numbers.set(child, `${number}.${(parts += 1)}`);
        } else if (name === 'task') {
          const place = this.children(el).filter((c) => c.localName === 'task').indexOf(child);
          // A task of a task has Roman numbers.
          this.numbers.set(child, `(${el.localName === 'task' ? ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii'][place] : String.fromCharCode(97 + place)})`);
        }
        else if (name === 'exercise' && el.localName?.startsWith('exercise')) this.numbers.set(child, String((exercises += 1)));
        else if (this.config.xml.projectsApart && (name === 'activity' || name === 'exploration')) this.numbers.set(child, `${number}.${(projects += 1)}`);
        // A figure in a figure has a letter, not a number of the section.
        else if ((name === 'figure' || name === 'table') && el.localName === 'sidebyside' && (el.parentNode as XmlElement).localName === 'figure') visit(child);
        else if (name === 'exercise' || name === 'figure' || name === 'table' || LABELS[name]) this.numbers.set(child, `${number}.${(things += 1)}`);
        visit(child);
      }
    };
    visit(section);
  }

  /** Lebl's script writes the numbers of LaTeX into his source. */
  number(el: XmlElement): string {
    return el.getAttribute('number') ?? this.numbers.get(el) ?? '';
  }

  /** The author's macros, those of PreTeXt and ours. KaTeX needs another name for \color with two arguments. */
  macros(): Map<string, string> {
    const all = this.root.getElementsByTagName('macros')[0]?.textContent ?? '';
    const macros = new Map(PRETEXT_MACROS);
    const operators = /\\DeclareMathOperator\{(\\\w+)\}\{(\w+)\}/g;
    for (const [, name = '', word = ''] of all.matchAll(operators)) macros.set(name, `\\operatorname{${word}}`);
    const text = all.replaceAll(operators, '');
    for (const part of text.trim().split(/\\(?:re)?newcommand/).slice(1)) {
      const [, name, byDefault, written] = /^\{(\\\w+)\}(?:\[\d\](?:\[([^\]{}]*)\])?)?\{([^]*)\}$/.exec(part.trim()) ?? [];
      if (name === undefined || written === undefined) throw new Error(`The source has the macro ${part}`);
      // An argument that may be left out always has its default: we stop at a formula that gives it.
      const body = byDefault === undefined ? written : written.replaceAll(/#(\d)/g, (_, n: string) => (n === '1' ? byDefault : `#${Number(n) - 1}`));
      macros.set(name, body.replaceAll(/\s+/g, ' ').replaceAll('\\color{', '\\textcolor{'));
    }
    return new Map([...macros, ...Object.entries(this.config.macros)]);
  }

  /** What the list of pictures says about a file of the source. */
  private picture(file: string) {
    // PreTeXt may name a drawing without its ending, and then it is the `.svg` file.
    const name = extname(file) ? basename(file) : `${basename(file)}.svg`;
    return Object.entries(this.config.pictures).find(([path]) => basename(path) === name)?.[1];
  }

  /** An ID leads to a picture that we leave out. */
  isPicturePlace(id: string): boolean {
    const el = this.find(id);
    return el !== undefined && [el, ...el.getElementsByTagName('image')].some((i) => i.localName === 'image' && this.picture(i.getAttribute('source') ?? '')?.removed);
  }

  /** The element of a section of our book, which is a page of the author. */
  section(id: string): XmlElement | undefined {
    const el = this.find(id);
    if (el) this.sections.set(el, id);
    return el;
  }

  isShown(el: XmlElement): boolean {
    return this.sections.has(el);
  }

  /** The section and the thing a link means: from the source the ID it names, from our files the ID it leads to. */
  target(id: string): string {
    let el: XmlElement | null | undefined = this.find(id.replace(/\.\d+$/, ''));
    // The author's page links to a formula of several rows, not to the row that the source names.
    if (el && !this.targets.has(el) && el.localName === 'md') el = [...el.getElementsByTagName('mrow')].find((row) => this.targets.has(row)) ?? el;
    if (el?.localName === 'chapter') el = this.children(el).find((c) => this.sections.has(c));
    while (el && !this.targets.has(el) && !this.sections.has(el)) el = el.parentNode as XmlElement | null;
    const name = el?.getAttributeNS(XML_ID, 'id');
    while (el && !this.sections.has(el)) el = el.parentNode as XmlElement | null;
    return `REF:${(el && this.sections.get(el)) ?? '?'}#${name ?? ''}`;
  }

  private read(file: string): XmlElement {
    const root = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/xml').documentElement;
    if (!root) throw new Error(`${file} is empty`);
    const include = (el: XmlElement) => {
      for (const child of this.children(el)) {
        // Text for a tool of the author's page, not XML.
        if (child.localName === 'include' && child.getAttribute('parse') === 'text') el.removeChild(child);
        else if (child.localName === 'include') el.replaceChild(this.read(join(dirname(file), child.getAttribute('href') ?? '')), child);
        else if (child.namespaceURI !== PREFIGURE) include(child);
        else {
          // How a drawing is made is not text, but the description of the whole drawing is.
          const inner = this.children(child).find((c) => c.localName === 'include')?.getAttribute('href');
          const made = inner ? this.read(join(dirname(file), inner)) : child;
          child.setAttribute('alt', made.getElementsByTagName('annotations')[0]?.getAttribute('text') ?? '');
        }
      }
    };
    include(root);
    return root;
  }

  children(el: XmlElement): XmlElement[] {
    return [...el.childNodes].filter((n): n is XmlElement => n.nodeType === 1);
  }

  child(el: XmlElement, name: string): XmlElement | undefined {
    return this.children(el).find((c) => c.localName === name);
  }

  /** A problem that the author's server makes: its label leads to the exercise, whose text is not in the source. */
  isOnline(id: string): boolean {
    const el = this.find(id);
    return el !== undefined && this.child(el, 'webwork') !== undefined;
  }

  isEmptyCell(id: string): boolean {
    const el = this.find(id);
    return el?.localName === 'sage' && this.text(el) === ' CELL ';
  }

  /** An ID of the author, or one made by PreTeXt from it: `sec-a-3` is the third element in `sec-a`. */
  find(id: string): XmlElement | undefined {
    const known = this.byId.get(id);
    if (known) return known;
    const [, parent, place] = /^(.+)-(\d+)$/.exec(id) ?? [];
    const el = parent === undefined ? undefined : this.find(parent);
    return el && this.children(el)[Number(place) - 1];
  }

  /** The text that the page should show for an element, in the order of the page. */
  text(el: XmlElement): string {
    const name = el.localName ?? '';
    const all = (nodes: Iterable<unknown> = el.childNodes) =>
      [...(nodes as Iterable<XmlElement>)].map((n) => (n.nodeType === 1 ? this.text(n) : n.nodeType === 3 || n.nodeType === 4 ? (n.nodeValue ?? '') : '')).join('');
    const title = () => {
      const t = this.child(el, 'title');
      // A full stop behind a formula is a part of the formula on the page, and stays.
      return t ? all(t.childNodes).trim().replace(/(?<!⟧)\.$/, '') : '';
    };
    const rest = (...first: string[]) => all([...el.childNodes].filter((n) => !first.includes((n as XmlElement).localName ?? '')));

    // A paragraph or an item is followed by the notes whose marks it holds itself.
    const notesOf = (node: XmlElement) =>
      (node.localName === 'fn' ? [node] : [...node.getElementsByTagName('fn')]).filter((note) => {
        let near = note.parentNode as XmlElement;
        while (near.localName !== 'p' && near.localName !== 'li') near = near.parentNode as XmlElement;
        return near === el;
      });

    // His own elements. His page shows the answers, folded, where PreTeXt hides those of Austin.
    if (this.config.xml.made) {
      // The index entry stands inside the word that it belongs to, before the full stop.
      if (name === 'idx') return '';
      if (name === 'answer') return ` ${all()} `;
      if (name === 'diffyqshr') return ' ';
      if (name === 'diffyqsbr') return ' ';
      if (name === 'nbsp') return '\u00a0';
      if (name === 'latex') return 'LaTeX';
      if (name === 'diffyqsimage') return ` IMAGE:${basename(el.getAttribute('source') ?? '')} ALT: ${this.child(el, 'shortdescription')?.textContent ?? ''} `;
    }
    // The author shows how an example is solved, folded; no other solution stands in the text.
    if (name === 'solution' && (el.parentNode as XmlElement).localName === 'example') return ` ${all()} `;
    if (HIDDEN.has(name)) return ' ';
    const number = this.number(el) && ` N:${this.number(el)}`;
    if (name in LABELS) return ` BOX:${LABELS[name]}${number} ${title()} ${rest('title')} `;
    switch (name) {
      // A heading of PreTeXt's own.
      case 'objectives':
        return ` BOX: Motivating Questions ${all()} `;
      case 'webwork':
        // The word in a sentence. A problem is handled with its exercise.
        if (el.getAttribute('source') || el.textContent?.trim()) throw new Error('The source has <webwork> outside an exercise');
        return 'WeBWorK';
      // In a formula PreTeXt writes a command, as long as what is missing.
      case 'fillin':
        return ['m', 'mrow', 'md'].includes((el.parentNode as XmlElement).localName ?? '') ? `\\fillinmath{${'X'.repeat(Number(el.getAttribute('characters') || 10))}}` : '_____';
      case 'mdash':
        return '—';
      case 'ndash':
        return '–';
      case 'nbsp':
        return '\u00a0';
      case 'degree':
        return '°';
      case 'times':
        return '×';
      case 'trademark':
        return '™';
      case 'registered':
        return '®';
      // Personal data, which we leave out.
      case 'email':
        return '';
      case 'response':
        // A field to write in, on another site.
        if (el.textContent?.trim()) throw new Error('The source has a <response> with text');
        return ' ';
      case 'exercise':
        if (this.child(el, 'webwork')) return ` BOX:Exercise${number} ${title()} ${all([...el.childNodes].filter((n) => ['introduction', 'conclusion'].includes((n as XmlElement).localName ?? '')))} ONLINE `;
        // Between the text an exercise is a checkpoint; at the end of a section it has only a number.
        return ` BOX:${this.config.xml.made || (el.parentNode as XmlElement).localName?.startsWith('exercise') ? 'Exercise' : 'Checkpoint'}${number} ${title()} ${rest('title')} `;
      case 'task':
        return ` BOX:Task${number} ${title()} ${rest('title')} `;
      case 'subsection':
      case 'exercises':
      case 'exercisegroup':
        return ` PART:${number} ${title() || (name === 'exercisegroup' ? 'Exercise Group' : 'Exercises')} ${rest('title')} `;
      case 'm':
        return formula(all());
      case 'mrow':
        return all();
      case 'md': {
        const rows = this.children(el).filter((c) => c.localName === 'mrow');
        const equation = el.getAttribute('eqnumber');
        if (rows.length === 0) return `${equation ? ` EQ:${equation}` : ''}${spaced(formula(all()))}`;
        const environment = el.getAttribute('alignment') === 'gather' || !rows.some((r) => /\\amp|&/.test(r.textContent ?? '')) ? 'gather' : 'align';
        // Numbered rows keep their numbers in the formula.
        const numbered = !this.config.xml.made && el.getAttribute('number') === 'yes';
        const star = numbered ? '' : '*';
        const tag = (r: XmlElement) => (!numbered ? '' : r.hasAttribute('eqnumber') ? `\\tag{${r.getAttribute('eqnumber')}}` : '\\notag');
        return spaced(formula(`\\begin{${environment}${star}}${rows.map((r) => `${this.text(r)}${tag(r)}`).join('\\\\')}\\end{${environment}${star}}`));
      }
      // The note stands behind its paragraph, however deep in it its mark is.
      case 'fn':
        return '';
      case 'p': {
        // The paragraph is divided at each list and each formula on its own line, and a note stands behind the part with its mark. A note in
        // a list of this paragraph stands in its item.
        let [out, notes] = ['', [] as XmlElement[]];
        const flush = () => {
          out += ` ${notes.map((n) => all(n.childNodes)).join(' ')} `;
          notes = [];
        };
        for (const node of [...el.childNodes] as XmlElement[]) {
          if (['md', 'ol', 'ul', 'dl'].includes(node.localName ?? '')) flush();
          out += all([node]);
          if (node.nodeType === 1) notes.push(...notesOf(node));
        }
        flush();
        return ` ${out} `;
      }
      case 'em':
      case 'alert':
      case 'pubtitle':
      case 'term':
        return `*${all().trim()}*`;
      case 'c':
        // A space at its start is part of the code.
        return `\`${all()}\``;
      case 'q':
        return `"${all().trim()}"`;
      case 'pretext':
        return 'PreTeXt';
      case 'copyright':
        return '©';
      case 'url':
        return `→${address(el.getAttribute('href') ?? '')}|${el.textContent?.trim() ? all().trim() : `\`${el.getAttribute('visual') ?? el.getAttribute('href')}\``}`;
      case 'xref':
        return `→${this.target(el.getAttribute('ref') ?? '')}${el.getAttribute('text') === 'custom' ? `|${all().trim()}` : ''}`;
      case 'ol': {
        const mark = /^\(?([1aAiI])\)?\.*$/.exec(el.getAttribute('marker') ?? '')?.[1] ?? 'default';
        return ` LIST:${mark} ${rest()} `;
      }
      case 'ul':
        return ` LIST: ${all()} `;
      case 'dl':
        return ` ${all()} `;
      case 'li':
        return ` ITEM ${(el.parentNode as XmlElement).localName === 'dl' ? `${this.text(this.child(el, 'title') as XmlElement)} ` : ''}${rest('title')} ${notesOf(el).map((n) => all(n.childNodes)).join(' ')} `;
      case 'title':
      case 'caption':
      case 'cell':
        return ` ${all().trim()} `;
      case 'figure':
      case 'table':
        return ` FIGURE${number} ${this.text(this.child(el, name === 'table' ? 'title' : 'caption') as XmlElement)} ${rest('title', 'caption')} `;
      case 'image': {
        const drawing = this.children(el).find((c) => c.namespaceURI === PREFIGURE);
        const file = drawing?.getAttribute('label') ?? (el.getAttribute('source') ?? '').replace(/^.*\//, '').replace(/\.\w+$/, '');
        const description = this.child(el, 'description');
        const picture = this.picture(el.getAttribute('source') ?? '');
        const { credit } = picture ?? {};
        // PreTeXt's own words for a picture that only has a long description.
        const alt = drawing?.getAttribute('alt') || (this.child(el, 'shortdescription')?.textContent?.trim() || 'described in detail following the image');
        const shown = picture?.removed ? 'PICTURE' : `IMAGE:${file} ALT: ${alt}`;
        const beside = credit ? `Picture: →${credit.url}|${credit.title} by ${credit.creator}, →${credit.licence.url}|${credit.licence.name}, ${credit.note}` : '';
        return ` ${shown} ${beside} ${description ? this.text(description) : ''} `;
      }
      case 'interactive':
        return ` INTERACTIVE:${el.getAttributeNS(XML_ID, 'id')} ${['description', 'instructions'].map((n) => this.child(el, n)).map((c) => (c ? this.text(c) : '')).join(' ')} `;
      case 'sage':
        return codeToken(this.child(el, 'input')?.textContent ?? '') || ' CELL ';
      case 'cd':
        return codeToken(el.textContent ?? '');
      case 'tabular':
      case 'row':
        return ` ${all()} `;
      default:
        if (!GROUPS.has(name)) throw new Error(`The source has <${name}>, which verify does not know`);
        return ` ${all()} `;
    }
  }
}

interface Shown {
  id: string;
  number: string;
  figures: { id: string; number: string; caption: string }[];
  title: string;
  html: string;
}

const attribute = (el: Tree.Element, name: string) => el.attrs.find((a) => a.name === name)?.value;
const isTag = (n: Tree.ChildNode): n is Tree.Element => 'tagName' in n;
const plainText = (n: Tree.ChildNode): string => ('value' in n ? n.value : 'childNodes' in n ? n.childNodes.map(plainText).join('') : '');

/** The same list from our files. `cellPage` is where the links to the empty cells of the section begin. */
function shownText(fragment: Tree.DocumentFragment, bookId: string, sourceUrl: string, cellPage: string, custom: Set<string>, source: Source, trial: boolean): string {
  const all = (nodes: Tree.ChildNode[]): string => nodes.map(read).join('');
  const read = (n: Tree.ChildNode): string => {
    if (!isTag(n)) return plainText(n);
    const css = attribute(n, 'class') ?? '';
    const kids = n.childNodes;
    if (css.startsWith('bk-fx')) {
      const equation = attribute(n, 'data-number');
      return n.tagName === 'div' ? `${equation ? ` EQ:${equation}` : ''}${spaced(formula(plainText(n)))}` : formula(plainText(n));
    }
    if (css === 'bk-code') return codeToken(plainText(n));
    if (css === 'bk-cell') {
      const href = attribute(kids[0] as Tree.Element, 'href') ?? '';
      return href.startsWith(cellPage) && source.isEmptyCell(href.slice(cellPage.length)) ? ' CELL ' : ` CELL→WRONG:${href} `;
    }
    if (css === 'bk-box') {
      const [title, ...body] = kids;
      const [, label = '', number = '', name = ''] = /^((?:[A-Z][a-z]+ )+(?=\d+\.\d)|)(\(\w+\)|\d[\d.]*|)([^]*)$/.exec(title ? all((title as Tree.Element).childNodes) : '') ?? [];
      const kind = label.trim() || (number.startsWith('(') ? 'Task' : number === '' ? '' : 'Exercise');
      return ` BOX:${kind}${number && ` N:${number.replace(/\.$/, '')}`} ${name.trim().replace(/\.$/, '')} ${all(body)} `;
    }
    switch (n.tagName) {
      case 'section': {
        const [title, ...body] = kids;
        return ` PART: ${all((title as Tree.Element).childNodes).replace(/^([\dA-Z]+(?:\.\d+)+) /, 'N:$1 ').replace(/\.$/, '')} ${all(body)} `;
      }
      case 'figure': {
        const caption = kids.find((k) => k.nodeName === 'figcaption') as Tree.Element;
        return ` FIGURE ${all(caption.childNodes).replace(/^(?:Figure|Table) ([\d.]+)\. /, 'N:$1 ')} ${all(kids.filter((k) => k !== caption))} `;
      }
      case 'img':
        return ` IMAGE:${(attribute(n, 'src') ?? '').replace(/^images\//, '').replace(/\.\w+$/, '')} ALT: ${attribute(n, 'alt')} `;
      case 'em':
      case 'strong':
        return `*${all(kids)}*`;
      case 'code':
        return `\`${all(kids)}\``;
      case 'sup':
      case 'summary':
        return '';
      case 'a': {
        const href = attribute(n, 'href') ?? '';
        const inside = href.startsWith(`/library/${bookId}/`);
        if (!inside && href.startsWith(`${sourceUrl}interactive-`)) return `INTERACTIVE:${href.slice(sourceUrl.length).replace('.html', '')}`;
        if (href.startsWith(cellPage) && source.isPicturePlace(href.slice(cellPage.length))) return 'PICTURE';
        if (href.startsWith(cellPage) && source.isOnline(href.slice(cellPage.length))) return 'ONLINE';
        const words = all(kids);
        // A trial leads out of itself to the author's page: the place there must be the one that the source names.
        const [, page, there] = (trial && href.startsWith(sourceUrl) ? /^([\w-]+)\.html(?:#([\w.-]+))?$/.exec(href.slice(sourceUrl.length)) : null) ?? [];
        if (page !== undefined) return `→${source.target(there ?? page)}${custom.has(tokens(words).join(' ')) ? `|${words}` : ''}`;
        if (!inside) return `→${address(href)}|${words}`;
        const [section = '', anchor] = href.slice(`/library/${bookId}/`.length).split('#');
        const place = source.target(anchor ?? section);
        return place.startsWith(`REF:${section}#`) ? `→${place}${custom.has(tokens(words).join(' ')) ? `|${words}` : ''}` : `→WRONG:${href}`;
      }
      case 'ol':
        return ` LIST:${attribute(n, 'type')} ${all(kids)} `;
      case 'ul':
        return ` LIST: ${all(kids)} `;
      case 'li':
      case 'dt':
        return ` ITEM ${all(kids)} `;
      default:
        return ` ${all(kids)} `;
    }
  };
  return all(fragment.childNodes);
}

const SIGNS: Record<string, string> = { lambda: 'λ', theta: 'θ', real: 'R', bcal: 'B', scal: 'S', laspan: 'Span', times: '×', cdot: '·', perp: '⊥', circ: '°', det: 'det', cos: 'cos', sin: 'sin', pm: '±', lt: '<', gt: '>', approx: '≈', arcsin: 'arcsin', cdots: '⋯', ldots: '…', Delta: 'Δ', infty: '∞', int: '∫', ln: 'ln', pi: 'π', rho: 'ρ', sqrt: '√', to: '→' };
/** Commands that leave only their argument in a caption as text. */
const SILENT = new Set(['text', 'frac', 'twovec', 'coords', 'len', 'left', 'right']);

/** A caption without what the formulas and their readable text write in different ways: spaces, brackets, accents and raised signs. */
const bare = (text: string) => text.normalize('NFKD').replaceAll('−', '-').replaceAll(/[\s{}()[\]|/,^_]|\p{M}/gu, '');

/** ID, number and bare caption of each figure, from its text. */
function captionsOf(fragment: Tree.DocumentFragment): string[] {
  const letters = (tex: string) =>
    tex.replaceAll(/\\[,;! ]/g, '').replaceAll(/\\([A-Za-z]+)/g, (command, name: string) => {
      const sign = SIGNS[name] ?? /^([a-z])(?:vec|hat|til)$/.exec(name)?.[1];
      if (sign === undefined && !SILENT.has(name)) throw new Error(`verify does not know ${command} in a caption`);
      return sign ?? '';
    });
  const read = (n: Tree.ChildNode): string => (!isTag(n) ? plainText(n) : attribute(n, 'class') === 'bk-fx' ? letters(plainText(n)) : n.childNodes.map(read).join(''));
  const found: string[] = [];
  const visit = (n: Tree.ChildNode) => {
    if (!isTag(n)) return;
    const caption = n.tagName === 'figure' ? n.childNodes.find((k) => k.nodeName === 'figcaption') : undefined;
    const [, number, text] = caption ? (/^(?:Figure|Table) ([\d.]+)\. ([^]*)$/.exec(read(caption)) ?? []) : [];
    if (caption) found.push([attribute(n, 'id'), number, bare(text ?? '')].join(' '));
    n.childNodes.forEach(visit);
  };
  fragment.childNodes.forEach(visit);
  return found;
}

/** What each colour of the author has become: in lines and arrows, and in areas. */
const COLOURS: Record<string, { line?: string; area?: string }> = {
  black: { line: '#1e2335', area: '#1e2335' },
  white: { line: '#f6f7fc', area: '#f6f7fc' },
  blue: { line: '#2f5bea', area: '#2f5bea' },
  '#8080ff': { line: '#6a86ee', area: '#9bb0f5' },
  lightblue: { area: '#98b3f8' },
  '#ccccff': { area: '#b9c9fa' },
  red: { line: '#d63a50', area: '#d63a50' },
  '#ff8080': { area: '#f09fad' },
  '#ff7777': { area: '#f09fad' },
  orange: { line: '#b85c00', area: '#b85c00' },
  yellow: { area: '#dbad2c' },
  magenta: { line: '#9c1d87' },
  '#333333': { line: '#333b55' },
  '#555555': { line: '#333b55' },
  '#777777': { line: '#626c8a', area: '#626c8a' },
  '#808080': { line: '#626c8a', area: '#626c8a' },
  gray: { line: '#838daa' },
  '#999999': { line: '#717b99' },
  '#aaaaaa': { line: '#838daa', area: '#a5adc2' },
  '#b3b3b3': { line: '#838daa', area: '#afb6c9' },
  '#bbbbbb': { line: '#b9c2d8', area: '#bcc2d2' },
  '#c7c7c7': { area: '#c6cbd9' },
  '#cccccc': { line: '#d5dbea', area: '#cfd4e0' },
  lightgray: { line: '#d5dbea' },
  '#d9d9d9': { area: '#dadee8' },
  '#dddddd': { area: '#dfe3ec' },
  '#e5e5e5': { area: '#e7eaf1' },
  '#e6e6e6': { line: '#e3e7f2' },
};

interface Drawn {
  tag: string;
  attributes: Map<string, string>;
  text: string;
  inAxes: boolean;
  inHead: boolean;
  /** The group of grid lines that it belongs to. */
  grid?: Drawn | undefined;
}

/** What a drawing draws: its elements with their attributes, and its text. */
function drawing(svg: string): Drawn[] {
  const tags = svg.replaceAll(/<!--[^]*?-->/g, '').matchAll(/<(\/?)([\w:]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>([^<]*)/g);
  const open: Drawn[] = [];
  const all: Drawn[] = [];
  for (const [, end = '', tag = '', inside = '', closed = '', text = ''] of tags) {
    if (end) open.pop();
    const attributes = new Map<string, string>();
    for (const [, name = '', a, b] of inside.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = a ?? b ?? '';
      if (/^(?:data-|focusable$|xmlns:)/.test(name)) continue;
      if (name !== 'style') attributes.set(name.replace(/^\w+:href$/, 'href'), value);
      else for (const [, property = '', v = ''] of value.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)) attributes.set(`style ${property}`, v.trim());
    }
    const parent = open.at(-1);
    const id = attributes.get('id') ?? '';
    const element: Drawn = {
      tag: end + tag,
      attributes,
      text: !end && tag === 'text' ? text : text.trim(),
      inAxes: parent?.inAxes === true || /-(?:axes|axis)(?:-[a-z\d]+)?$/.test(id),
      inHead: parent?.inHead === true || tag === 'marker',
    };
    element.grid = parent?.grid ?? (tag === 'g' && id.endsWith('-grid') ? element : undefined);
    all.push(element);
    if (closed) all.push({ tag: `/${tag}`, attributes: new Map(), text: '', inAxes: false, inHead: false });
    else if (!end) open.push(element);
  }
  return all;
}

/** The corners of a shape, to know the line around a whole picture. */
const places = (numbers: string[]) => {
  const pairs = numbers.flatMap((n, i) => (i % 2 ? [] : [`${Number(n)},${Number(numbers[i + 1])}`]));
  return new Set(pairs);
};

/** Says how our drawing differs from the author's in more than the look, by rules that do not come from the converter. */
export function drawingDifference(mine: string, author: string): string | undefined {
  const [ours, theirs] = [drawing(mine), drawing(author)];
  if (ours.length !== theirs.length) return `${ours.length} elements for ${theirs.length}`;
  const picture = theirs.find((e) => e.tag === 'rect')?.attributes;
  const [x = 0, y = 0, w = 0, h = 0] = ['x', 'y', 'width', 'height'].map((n) => Number(picture?.get(n)));
  const border = places([x, y, x + w, y, x, y + h, x + w, y + h].map(String));
  const authors = new Map<string, string>();
  const has = (tag: string, end: string) => theirs.some((e) => e.tag === tag && e.attributes.get('id')?.endsWith(end));
  // The grids that the text asks the reader to follow have slanted lines, 1 wide or around a square that is moved.
  const followed = new Set(
    theirs.flatMap(({ tag, attributes, grid }) => {
      if (tag !== 'line' || !grid) return [];
      const at = (n: string) => attributes.get(n) ?? grid.attributes.get(n);
      const isThin = at('stroke-width') === '1';
      if (!['#ccc', 'lightgray'].includes(at('stroke') ?? '')) return [];
      return at('x1') !== at('x2') && at('y1') !== at('y2') && (isThin || has('path', '-square')) ? [grid] : [];
    }),
  );
  const areAxesThinner = followed.size === 0 && !has('path', '-grid');

  for (const [i, a] of theirs.entries()) {
    const b = ours[i] as Drawn;
    const id = a.attributes.get('id') ?? '';
    const where = `<${a.tag}> ${id}`;
    if (a.tag !== b.tag || a.text !== b.text) return `${where} "${a.text}": now <${b.tag}> "${b.text}"`;
    // What has no colour in an SVG image is black.
    if (i === 0 && !a.attributes.has('fill')) a.attributes.set('fill', 'black');
    const expected = new Map(a.attributes);
    if (i === 0) expected.set('style background', '#f6f7fc');

    const shape = places(a.attributes.get('d')?.match(/-?[\d.]+/g) ?? []);
    const isBorder =
      a.attributes.get('fill') === 'none' &&
      /-__(?:path|use)-\d+$/.test(id) &&
      (/-border$/.test(a.attributes.get('href') ?? '') || (shape.size === 4 && [...shape].every((p) => border.has(p))));
    const isNamedLine = a.tag === 'line' && !id.includes('-__line-');
    for (const kind of ['stroke', 'fill', 'style stroke', 'style fill']) {
      const value = a.attributes.get(kind);
      if (value === undefined || value === 'none') continue;
      const isLine = kind.endsWith('stroke') || a.inHead;
      const written = value === 'currentColor' ? 'black' : value.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
      let colour = COLOURS[written]?.[isLine ? 'line' : 'area'];
      if (!colour) return `${where}: the ${kind} ${value} is not in the table`;
      if (kind === 'stroke' && value === 'black' && (a.inAxes || isBorder)) colour = a.inAxes ? '#414a68' : '#c3cbdf';
      if (kind === 'stroke' && ((written === '#cccccc' && isNamedLine) || (colour === '#d5dbea' && a.grid && followed.has(a.grid)))) colour = '#838daa';
      if (written === 'gray' && followed.size > 0) colour = '#717b99';
      const before = authors.get(colour);
      if (before !== undefined && before !== written) return `${where}: ${before} and ${written} have become one colour`;
      authors.set(colour, written);
      expected.set(kind, colour);
    }

    const [width, arrow] = [a.attributes.get('stroke-width'), a.attributes.has('marker-end')];
    if (width === '2' && a.inAxes && areAxesThinner && a.attributes.get('stroke') === 'black') expected.set('stroke-width', '1.5');
    if (width === '3' && arrow) expected.set('stroke-width', '3.75');
    if (a.tag === 'marker' && (a.attributes.get('markerUnits') !== 'userSpaceOnUse' || a.attributes.has('viewBox'))) return `${where}: a marker in other units`;
    if (a.tag === 'marker' && !id.includes('-mid-')) {
      // The same picture in a larger window, whose tip is as far from the end of the line as before.
      const size = (e: Drawn) => ['markerWidth', 'markerHeight', 'refX'].map((n) => Number(e.attributes.get(n)));
      const [aw = 0, ah = 0, ax = 0] = size(a);
      const [bw = 0, bh = 0, bx = 0] = size(b);
      const scale = bw / aw;
      const tip = (ref: number) => (id.includes('-start-') ? ref : aw - ref);
      if (Math.abs(scale - 1.25) > 0.001 || Math.abs(bh / ah - scale) > 0.001 || Math.abs(tip(bx) * scale - tip(ax)) > 0.002) return `${where}: the head of the arrow is at another place`;
      expected.set('viewBox', `0 0 ${aw} ${ah}`);
      for (const n of ['markerWidth', 'markerHeight', 'refX']) expected.set(n, b.attributes.get(n) ?? '');
    }
    for (const n of new Set([...expected.keys(), ...b.attributes.keys()])) {
      if (expected.get(n) !== b.attributes.get(n)) return `${where}: ${n} is ${b.attributes.get(n)}, not ${expected.get(n)}`;
    }
  }
  return undefined;
}

/** Compares each image with the author's file of that name, which must be there: a drawing but for its look, all others exactly. */
export async function verifyImages(config: Pick<Config, 'pictures' | 'dataColours' | 'authorColours' | 'rasterAbove'>, folder: string, files: string, say: (line: string) => void): Promise<boolean> {
  const theirs = new Map(
    readdirSync(files, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(?:svg|jpg|png)$/.test(f))
      .map((f) => [basename(f).replace(/-diagcess\.svg$/, '.svg').replace(/\.png$/, '.webp'), join(files, f)]),
  );
  const names = readdirSync(join(folder, 'images'));
  const points = async (file: string) => (await sharp(readFileSync(file)).ensureAlpha().raw().toBuffer()).toString('base64');
  const unchanged = new Set([...Object.keys(config.dataColours), ...Object.keys(config.pictures).map((path) => basename(path))]);
  const text = (file: string, theirs = false) => {
    const elements = drawing(readFileSync(file, 'utf8'));
    const root = elements.find((e) => e.tag === 'svg')?.attributes;
    // We name the view box that the size stands for, where the author names none.
    if (theirs && root && root.has('width') && !root.has('viewBox')) root.set('viewBox', `0 0 ${root.get('width')} ${root.get('height')}`);
    return JSON.stringify(elements.map(({ tag, attributes, text: own }) => [tag, [...attributes].sort(([a], [b]) => (a < b ? -1 : 1)), own]));
  };
  const difference = async (name: string): Promise<string | undefined> => {
    const [mine, author] = [join(folder, 'images', name), theirs.get(name) ?? (config.rasterAbove ? theirs.get(name.replace(/\.webp$/, '.svg')) : undefined)];
    // A drawing with very many pieces is stored as its points.
    if (author?.endsWith('.svg') && name.endsWith('.webp')) {
      const drawn = await sharp(readFileSync(author), { density: 216 }).ensureAlpha().raw().toBuffer();
      return drawn.toString('base64') === (await points(mine)) ? undefined : 'not the points of the drawing of the author';
    }
    if (author === undefined) return 'the author has no such file';
    if (extname(name) === '.svg' && !unchanged.has(name) && !config.authorColours) return drawingDifference(readFileSync(mine, 'utf8'), readFileSync(author, 'utf8'));
    const same = extname(name) === '.svg' ? text(mine) === text(author, true) : extname(name) === '.webp' ? (await points(mine)) === (await points(author)) : readFileSync(mine).equals(readFileSync(author));
    return same ? undefined : 'not as the author made it';
  };
  const wrong: string[] = [];
  for (const name of names) {
    const d = await difference(name);
    if (d !== undefined) wrong.push(`${name}: ${d}`);
  }
  say(`${names.length} images, ${wrong.length} that differ from the author's in more than the look`);
  wrong.forEach(say);
  return wrong.length === 0;
}

/** Finds where two lists differ, and goes on where they agree again. */
export function differences(expected: string[], found: string[]): { expected: string; found: string }[] {
  const out: { expected: string; found: string }[] = [];
  let i = 0;
  let j = 0;
  const same = (a: number, b: number) => [0, 1, 2].every((k) => expected[a + k] === found[b + k]);
  while (i < expected.length || j < found.length) {
    if (expected[i] === found[j]) {
      i += 1;
      j += 1;
      continue;
    }
    let [a, b] = [expected.length, found.length];
    search: for (let distance = 1; distance < 3000; distance += 1) {
      for (let k = 0; k <= distance; k += 1) {
        if (i + k <= expected.length && j + distance - k <= found.length && same(i + k, j + distance - k)) {
          [a, b] = [i + k, j + distance - k];
          break search;
        }
      }
    }
    out.push({ expected: expected.slice(i, a).join(' '), found: found.slice(j, b).join(' ') });
    [i, j] = [a, b];
  }
  return out;
}

/**
 * An appendix with answers, which PreTeXt writes from the answers of all activities or exercises: the source has no such text. Compared are
 * the introduction, the number of each activity or exercise with an answer, and each answer, in the order of the book. The headings of
 * chapters, sections and parts between them are not.
 */
function answers(source: Source, el: XmlElement, ours: Tree.DocumentFragment, read: (nodes: Tree.ChildNode[]) => string): [string, string] {
  const kind = el.getAttribute('project') ? 'activity' : 'exercise';
  const introduction = source.child(el, 'introduction');
  let expected = introduction ? source.text(introduction) : '';
  for (const chapter of source.root.getElementsByTagName('chapter')) {
    for (const item of chapter.getElementsByTagName(kind)) {
      // PreTeXt shows no answer of a task that is divided into tasks.
      const given = [...item.getElementsByTagName('answer')].filter((a) => !source.child(a.parentNode as XmlElement, 'task'));
      if (given.length === 0) continue;
      expected += ` ITEM:${source.number(item)} ${given.flatMap((a) => source.children(a)).map((c) => source.text(c)).join(' ')} `;
    }
  }
  const elements = (node: Tree.DocumentFragment | Tree.Element): Tree.Element[] => node.childNodes.filter(isTag).flatMap((n) => [n, ...elements(n)]);
  const first = ours.childNodes.findIndex((n) => /^(?:h[23]|div)$/.test(n.nodeName));
  let found = read(ours.childNodes.slice(0, first));
  for (const n of elements(ours)) {
    const css = attribute(n, 'class') ?? '';
    // A box in the section itself is one activity or exercise; the boxes in it are its tasks.
    if (css === 'bk-box' && !(n.parentNode && 'attrs' in n.parentNode && attribute(n.parentNode, 'class') === 'bk-box')) {
      const number = /\d+(?:\.\d+)*/.exec(plainText(n.childNodes[0] as Tree.ChildNode))?.[0] ?? '';
      // An exercise stands there with the numbers of its chapter, section and part in front.
      found += ` ITEM:${kind === 'exercise' ? number.split('.').at(-1) : number} `;
    }
    if (css === 'bk-more' && plainText(n.childNodes[0] as Tree.ChildNode) === 'Answer') found += read(n.childNodes.slice(1));
  }
  return [expected, found];
}

export function verifyBook(config: Config, folder: string, sourceFolder: string, say: (line: string) => void, reasons = REASONS[config.id] ?? []): boolean {
  const source = new Source(sourceFolder, config);
  const sections = readdirSync(join(folder, 'sections')).map((file) => JSON.parse(readFileSync(join(folder, 'sections', file), 'utf8')) as Shown);
  for (const { id } of sections) source.section(id);
  const custom = new Set([...source.root.getElementsByTagName('xref')].filter((x) => x.getAttribute('text') === 'custom').map((x) => tokens(source.text(x)).join(' ').replace(/^[^|]*\|/, '')));
  const open = new Set(reasons);
  let ok = true;
  const macros = source.macros();
  const { macros: ours } = JSON.parse(readFileSync(join(folder, 'book.json'), 'utf8')) as { macros: Record<string, string> };
  for (const name of new Set([...macros.keys(), ...Object.keys(ours)])) {
    if (macros.get(name) === ours[name]) continue;
    say(`The macro ${name}\n  source: ${macros.get(name)}\n  ours:   ${ours[name]}`);
    ok = false;
  }
  for (const name of ['chapter', 'appendix', 'preface', 'acknowledgement', 'dedication']) {
    for (const el of [...source.root.getElementsByTagName(name)].flatMap((e) => (name === 'chapter' ? source.children(e).filter((c) => c.localName !== 'title') : [e]))) {
      if (source.isShown(el)) continue;
      if (config.trial && !config.trial.chapters.some((id) => source.find(id)?.contains(el))) continue;
      say(`${el.getAttributeNS(XML_ID, 'id') ?? el.localName}: in the source and not in the book`);
      ok = false;
    }
  }
  for (const { id, number, title, html, figures } of sections) {
    const el = source.section(id);
    if (!el) {
      say(`${id}: not in the source`);
      ok = false;
      continue;
    }
    const heading = source.child(el, 'title');
    const name = heading && tokens(source.text(heading)).join(' ');
    // Emptied and not removed: the IDs made by PreTeXt count it.
    if (heading) heading.textContent = '';
    const shown = (nodes: Tree.DocumentFragment) => shownText(nodes, config.id, config.source.url, `${config.source.url}${id}.html#`, custom, source, config.trial !== undefined);
    const [wanted, have] =
      el.localName === 'solutions'
        ? answers(source, el, parseFragment(html), (nodes) => shown({ nodeName: '#document-fragment', childNodes: nodes }))
        : [source.text(el), shown(parseFragment(html))];
    const [expected, found] = [tokens(wanted), tokens(have)];
    if (name !== undefined && name !== tokens(title).join(' ')) {
      say(`${id}: the title is ${title}`);
      ok = false;
    }
    if (number !== source.number(el)) {
      say(`${id}: the number is ${number}`);
      ok = false;
    }
    const captions = captionsOf(parseFragment(html));
    figures.forEach((f, i) => {
      if (captions[i] === [f.id, f.number, bare(f.caption)].join(' ')) return;
      say(`${id}: the figure ${f.id} ${f.number} is listed with another caption: ${f.caption}\n  ${captions[i]}\n  ${bare(f.caption)}`);
      ok = false;
    });
    if (figures.length !== captions.length) {
      say(`${id}: ${captions.length} figures, ${figures.length} in the list`);
      ok = false;
    }
    const count = (kind: RegExp) => `${expected.filter((t) => kind.test(t)).length}/${found.filter((t) => kind.test(t)).length}`;
    const differs = differences(expected, found).filter((d) => {
      const reason = reasons.find((r) => r.section === id && r.expected === d.expected && r.found === d.found);
      if (reason) open.delete(reason);
      return !reason;
    });
    say(`${id}: words ${expected.length}/${found.length}, formulas ${count(/⟦/)}, images ${count(/^IMAGE:/)}, empty cells ${count(/^CELL$/)}, exercises ${count(/^BOX:Exercise$/)}, other boxes ${count(/^BOX:(?!Exercise$)/)}, ${differs.length} differences`);
    for (const d of differs) say(`  source: ${d.expected.slice(0, 300)}\n  ours:   ${d.found.slice(0, 300)}`);
    if (differs.length > 0) ok = false;
  }
  for (const r of open) say(`A reason that is not needed: ${r.section}, ${r.expected} / ${r.found}`);
  return ok && open.size === 0;
}
