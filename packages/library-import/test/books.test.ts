import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { parseWidget } from '@qmath/render';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkHtml } from '../src/check.js';
import { CONFIGS, keepsColours, type Config } from '../src/config.js';
import { cleanSvg } from '../src/image.js';
import { bookSchema, indexSchema, interactiveSchema, searchSchema, sectionSchema } from '../src/schema.js';
import { checkTex } from '../src/tex.js';

/** `LIBRARY_BOOKS` runs the same checks on a trial, which is not committed. */
const trial = process.env.LIBRARY_BOOKS;
const root = trial ?? join(import.meta.dirname, '../../../apps/web/public/content/books');
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), 'utf8'));
const { books } = indexSchema.parse(read('index.json'));

it('holds the index and one edition of each book in it, and nothing else', () => {
  expect(readdirSync(root).sort()).toEqual(['index.json', ...books.map((b) => b.id)].sort());
  for (const b of books) expect(readdirSync(join(root, b.id))).toEqual([b.edition]);
});

it.skipIf(trial)('has one list of the drawings that keep their colours, in the importer and in the page', () => {
  const css = readFileSync(join(root, '../../../features/library/library.css'), 'utf8');
  const inPage = [...css.matchAll(/\[src\$='\/([\w.-]+\.svg)'\]/g)].map((m) => m[1]);
  const byFolder = books.filter((b) => CONFIGS[b.id]?.authorColours);
  const images = books.flatMap((b) => (byFolder.includes(b) ? [] : readdirSync(join(root, b.id, b.edition, 'images')).filter((name) => name.endsWith('.svg') && CONFIGS[b.id] !== undefined && keepsColours(CONFIGS[b.id] as Config, name))));
  expect(inPage.sort()).toEqual(images.sort());
  expect([...css.matchAll(/\[src\*='\/books\/([\w-]+)\/'\]/g)].map((m) => m[1])).toEqual(byFolder.map((b) => b.id));
  expect(inPage).toContain('license.svg');
});

describe.each(books)('$id', (entry) => {
  const folder = join(entry.id, entry.edition);
  const files = readdirSync(join(root, folder), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  const book = bookSchema.parse(read(join(folder, 'book.json')));
  const list = book.chapters.flatMap((c) => c.sections);
  const sections = list.map((s) => ({ ...s, ...sectionSchema.parse(read(join(folder, 'sections', `${s.id}.json`))) }));
  const checked = new Map(sections.map((s) => [s.id, checkHtml(s.html)]));
  const images = new Set([...checked.values()].flatMap((c) => c.images.map((i) => i.src)));

  it('says the same in the index and in the book, with a licence and a source', () => {
    expect(book).toMatchObject(entry);
    expect(sections.map(({ id, number, title }) => ({ id, number, title }))).toEqual(list);
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
  });

  it('is below 15 MB and has no other files', () => {
    const allowed = new Set(['book.json', 'search.json', 'interactive.json', ...list.map((s) => `sections/${s.id}.json`), ...images]);
    expect(files.map((f) => relative(join(root, folder), f)).filter((f) => !allowed.has(f))).toEqual([]);
    expect(files.reduce((sum, f) => sum + statSync(f).size, 0)).toBeLessThan(15_000_000);
  });

  it('lists the blocks and figures of each section', () => {
    for (const s of sections) {
      expect(s.blocks).toEqual(checked.get(s.id)?.blocks);
      expect(s.figures.map((f) => f.id)).toEqual([...s.html.matchAll(/<figure class="bk-figure" id="([^"]+)"/g)].map((m) => m[1]));
      // Plain text: no element, no TeX.
      expect(s.figures.filter((f) => /<\/?[a-z]|[\\⟦]|^$/.test(f.caption))).toEqual([]);
    }
  });

  it('has a target for each link and each search entry', () => {
    const there = (sectionId: string, anchor?: string) => anchor === undefined ? checked.has(sectionId) : (checked.get(sectionId)?.ids.includes(anchor) ?? false);
    const links = [...checked.values()].flatMap((c) => c.links);
    expect(links.filter((href) => {
      const [, bookId, sectionId = '', anchor] = /^\/library\/([^/#]+)\/([^/#]+)(?:#([^#]+))?$/.exec(href) ?? [];
      return bookId !== book.id || !there(sectionId, anchor);
    })).toEqual([]);
    const { entries } = searchSchema.parse(read(join(folder, 'search.json')));
    expect(entries.filter((e) => e.kind === 'heading' && !e.anchor).map(({ sectionId, text }) => ({ sectionId, text }))).toEqual(list.map((s) => ({ sectionId: s.id, text: s.title })));
    expect(entries.filter((e) => !there(e.sectionId, e.anchor))).toEqual([]);
  });

  it.runIf(existsSync(join(root, folder, 'interactive.json')))('has an interactive figure in each numbered chapter, each after an element that stands between the blocks', () => {
    const { figures } = interactiveSchema.parse(read(join(folder, 'interactive.json')));
    expect(new Set(figures.map((f) => f.after)).size).toBe(figures.length);
    for (const { after, widget } of figures) {
      // With every option of the file in it: an unknown one would be left out without a word.
      expect(parseWidget(widget), after).toMatchObject({ ok: true, widget });
      const [home, ...others] = sections.filter((s) => checked.get(s.id)?.ids.includes(after));
expect(others, after).toEqual([]);
      // Not a list item, a cell or a caption: inside one of those a figure would stand in a block, where the marks are counted.
      expect(home?.html, after).toMatch(new RegExp(`<(figure|div|p|pre)\\b[^>]* id="${after}"`));
    }
    const withFigure = book.chapters.filter((c) => c.sections.some((s) => figures.some((f) => checked.get(s.id)?.ids.includes(f.after))));
    expect(withFigure.map((c) => c.number)).toEqual(book.chapters.map((c) => c.number).filter((n) => /^\d+$/.test(n)));
  });

  it('has each image, and each drawing holds nothing but a drawing', () => {
    expect([...images].filter((src) => !existsSync(join(root, folder, src)))).toEqual([]);
    for (const src of images) {
      if (!src.endsWith('.svg')) continue;
      const svg = readFileSync(join(root, folder, src), 'utf8');
      expect(cleanSvg(svg, true).svg).toBe(svg);
    }
  }, 60_000);

  it('has pictures of the type that their names say', async () => {
    const types: Record<string, string> = { '.jpg': 'jpeg', '.webp': 'webp' };
    for (const src of images) if (!src.endsWith('.svg')) expect((await sharp(join(root, folder, src)).metadata()).format, src).toBe(types[extname(src)]);
  });

  it('has formulas that the installed KaTeX renders', () => {
    const formulas = new Map([...checked.values()].flatMap((c) => c.formulas).map((f) => [`${f.display}${f.tex}`, f]));
    for (const { tex, display } of formulas.values()) expect(() => checkTex(tex, display, book.macros)).not.toThrow();
  }, 120_000);
});
