import { checkChapterPage, convertPage, readContents, readIndex, type Page, type PageSource } from './convert.js';
import { checkHtml } from './check.js';
import type { Config } from './config.js';
import type { Image } from './image.js';
import { bookSchema, indexSchema, searchSchema, sectionSchema, type Book, type Search, type Section } from './schema.js';

export interface Input {
  config: Config;
  fetchedAt: string;
  page: (id: string) => string;
  /** Every image, by its path on the author's site. */
  images: Map<string, Image>;
  describe: (path: string) => string;
}

export interface Output {
  /** Path below `/content/books/{id}/{edition}/` and content. */
  files: Map<string, string | Buffer>;
  report: { sections: number; formulas: number; images: number; interactive: ({ section: string } & Page['interactive'][number])[]; emptyCells: string[] };
}

export const json = (value: unknown): string => `${JSON.stringify(value, null, 1)}\n`;

/** All files of an edition, or an error that names what is wrong. The same input gives the same bytes. */
export function convertBook({ config, fetchedAt, page, images, describe }: Input): Output {
  const chapters = readContents(page(config.contents), config.trial?.chapters);
  const source: PageSource = {
    url: config.source.url,
    bookId: config.id,
    chapterPages: new Map(chapters.map((c) => [c.id, c.sections[0]?.id ?? c.id])),
    https: config.https,
    ...(config.trial && { pages: new Set(chapters.flatMap((c) => [c.id, ...c.sections.map((s) => s.id)])) }),
    ...(config.drawings && { drawings: config.drawings }),
    image: (path) => {
      const image = images.get(path);
      if (!image) throw new Error(`The image ${path} is missing`);
      return image;
    },
    pictures: config.pictures,
    macros: config.macros,
    column: config.column,
    describe,
  };
  const sections = chapters.flatMap((c) => c.sections);
  // The page of the front matter is the title page, and an appendix is its own section.
  for (const { id } of chapters) if (id !== config.contents && !sections.some((s) => s.id === id)) checkChapterPage(page(id), id);
  const pages = new Map(sections.map(({ id }) => [id, convertPage(page(id), id, source)]));

  for (const { id, number, title } of sections) {
    const own = pages.get(id);
    if (own?.title !== title || own.number.replace(/\.$/, '') !== number) throw new Error(`${id}: the contents call it "${number} ${title}", the page "${own?.number} ${own?.title}"`);
  }
  const macros = pages.values().next().value?.macros ?? {};
  for (const [id, p] of pages) if (json(p.macros) !== json(macros)) throw new Error(`${id}: other macros than the pages before it`);

  /** Where a link leads: the section and, unless it is the section itself, an ID that is there. */
  const place = (from: string, sectionId: string, anchor: string | undefined): { sectionId: string; anchor?: string } => {
    const target = pages.get(sectionId);
    if (!target) throw new Error(`${from}: a link to ${sectionId}, which is not a section of the book`);
    if (anchor === undefined || anchor === sectionId) return { sectionId };
    let to = anchor;
    for (let next = target.aliases.get(to); next !== undefined; next = target.aliases.get(to)) to = next;
    if (!target.html.includes(` id="${to}"`)) throw new Error(`${from}: a link to ${anchor} in ${sectionId}, which is not there`);
    return { sectionId, anchor: to };
  };

  const files = new Map<string, string | Buffer>();
  const taken = new Map<string, string>();
  const search: Search['entries'] = [];
  for (const { id, number, title } of sections) {
    const p = pages.get(id) as Page;
    const html = p.html.replaceAll(/ href="\/library\/[^/"]+\/([^"#]+)(?:#([^"]+))?"/g, (_, sectionId: string, anchor?: string) => {
      const to = place(id, sectionId, anchor);
      return ` href="/library/${config.id}/${to.sectionId}${to.anchor ? `#${to.anchor}` : ''}"`;
    });
    const checked = checkHtml(html);
    const section: Section = { id, number, title, html, blocks: checked.blocks, figures: p.figures };
    files.set(`sections/${id}.json`, json(sectionSchema.parse(section)));
    search.push({ kind: 'heading', text: title, sectionId: id }, ...p.headings.map((h) => ({ kind: 'heading' as const, text: h.text, sectionId: id, anchor: h.anchor })));
    for (const path of p.images) {
      const image = source.image(path);
      if ((taken.get(image.name) ?? path) !== path) throw new Error(`${path} and ${taken.get(image.name)} have the same name`);
      taken.set(image.name, path);
      files.set(`images/${image.name}`, image.bytes);
    }
  }
  const terms = readIndex(page(config.index));
  for (const word of Object.keys(config.indexWords)) if (!terms.some((t) => t.text === word)) throw new Error(`The index has no "${word}" to correct`);
  // The index of a trial is that of the whole book.
  for (const { text, sectionId, anchor } of terms.filter((t) => !source.pages || source.pages.has(t.sectionId))) search.push({ kind: 'term', text: config.indexWords[text] ?? text, ...place('index', sectionId, anchor) });

  const { id, edition, lang, title, authors, subject, licence, source: from, changes } = config;
  const book: Book = { id, edition, lang, title, authors, subject, licence, source: { ...from, fetchedAt }, changes, macros, chapters };
  files.set('book.json', json(bookSchema.parse(book)));
  files.set('search.json', json(searchSchema.parse({ entries: search })));

  return {
    files,
    report: {
      sections: pages.size,
      formulas: [...pages.values()].reduce((n, p) => n + p.formulas, 0),
      images: taken.size,
      interactive: [...pages].flatMap(([section, p]) => p.interactive.map((i) => ({ section, ...i }))),
      emptyCells: [...pages.values()].flatMap((p) => p.emptyCells),
    },
  };
}

/** `index.json` with this book in it, in the order of the IDs. */
export function withBook(index: unknown, { id, edition, lang, title, authors, subject, licence }: Config): string {
  const { books } = indexSchema.parse(index);
  const entry = { id, edition, lang, title, authors, subject, licence };
  return json(indexSchema.parse({ books: [...books.filter((b) => b.id !== id), entry].sort((a, b) => (a.id < b.id ? -1 : 1)) }));
}

